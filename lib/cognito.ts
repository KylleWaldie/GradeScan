// Talks to AWS Cognito (sign up, sign in, passwords) directly over HTTPS.
// Each call is a POST to the Cognito endpoint with the operation name in the X-Amz-Target header.
// None of these calls need AWS keys: Cognito allows them for the app's client ID.
import { COGNITO_CLIENT_ID, COGNITO_REGION } from './config';

const ENDPOINT = `https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`;

export type Tokens = {
  accessToken: string;   // sent to our backend with each request
  idToken: string;       // holds the user's email
  refreshToken: string;  // gets new tokens when the access token expires (after about an hour)
  expiresAt: number;     // when the access token expires, in ms
};

export class CognitoError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const FRIENDLY: Record<string, string> = {
  NotAuthorizedException: 'Wrong email or password.',
  UserNotFoundException: 'Wrong email or password.',
  UsernameExistsException: 'An account with this email already exists. Sign in instead.',
  CodeMismatchException: "That code isn't right. Check the email and try again.",
  ExpiredCodeException: 'That code has expired. Send a new one.',
  LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Wait a few minutes and try again.',
  UserNotConfirmedException: 'Verify your email first.',
};

async function call<T = any>(operation: string, body: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': `AWSCognitoIdentityProviderService.${operation}`,
      },
      body: JSON.stringify({ ClientId: COGNITO_CLIENT_ID, ...body }),
    });
  } catch {
    throw new CognitoError('NetworkError', 'Could not reach the sign-in service. Check your internet connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String(data.__type ?? 'Error').split('#').pop() as string;
    // Password rule messages from Cognito are already readable ("Password must have uppercase characters")
    const message = FRIENDLY[code] ?? String(data.message ?? 'Something went wrong. Try again.').replace(/^Password did not conform with policy: /, '');
    throw new CognitoError(code, message);
  }
  return data as T;
}

function toTokens(result: any, refreshToken?: string): Tokens {
  return {
    accessToken: result.AccessToken,
    idToken: result.IdToken,
    refreshToken: result.RefreshToken ?? refreshToken,
    expiresAt: Date.now() + (result.ExpiresIn ?? 3600) * 1000,
  };
}

/** The data inside a token (its middle part). */
export function tokenClaims(jwt: string): Record<string, any> {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part.padEnd(part.length + ((4 - (part.length % 4)) % 4), '=')));
  } catch {
    return {};
  }
}

export const signUp = (email: string, password: string) =>
  call('SignUp', { Username: email, Password: password, UserAttributes: [{ Name: 'email', Value: email }] });

export const confirmSignUp = (email: string, code: string) =>
  call('ConfirmSignUp', { Username: email, ConfirmationCode: code.trim() });

export const resendCode = (email: string) => call('ResendConfirmationCode', { Username: email });

export async function signIn(email: string, password: string): Promise<Tokens> {
  let r = await call('InitiateAuth', {
    AuthFlow: 'USER_AUTH',
    AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: 'PASSWORD', PASSWORD: password },
  });
  if (r.ChallengeName === 'SELECT_CHALLENGE') {
    r = await call('RespondToAuthChallenge', {
      ChallengeName: 'SELECT_CHALLENGE',
      Session: r.Session,
      ChallengeResponses: { USERNAME: email, ANSWER: 'PASSWORD', PASSWORD: password },
    });
  }
  if (!r.AuthenticationResult) {
    throw new CognitoError(r.ChallengeName ?? 'Error', 'This account needs a sign-in step the app does not support yet.');
  }
  return toTokens(r.AuthenticationResult);
}

export async function refresh(refreshToken: string): Promise<Tokens> {
  const r = await call('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: refreshToken } });
  return toTokens(r.AuthenticationResult, refreshToken);
}

export const forgotPassword = (email: string) => call('ForgotPassword', { Username: email });

export const confirmForgotPassword = (email: string, code: string, password: string) =>
  call('ConfirmForgotPassword', { Username: email, ConfirmationCode: code.trim(), Password: password });

/** Sign-out: makes the refresh token useless, so a copied token can't be used later. */
export const revoke = (refreshToken: string) => call('RevokeToken', { Token: refreshToken });
