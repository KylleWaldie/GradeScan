// Where the app connects. Set EXPO_PUBLIC_API_URL to use another server, e.g. the local Docker backend:
//   EXPO_PUBLIC_API_URL=http://localhost:7860 npx expo start --web
export const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://enderbearer-pokegrader.hf.space';

// AWS Cognito (login). These are public IDs, not secrets.
export const COGNITO_REGION = 'us-east-2';
export const COGNITO_CLIENT_ID = '6kfg80vhdjjo8vggu48k3dltev';

// The local Docker backend also accepts "dev-<name>" logins, so the app can be tested without an account
export const IS_LOCAL_API = /localhost|127\.0\.0\.1|192\.168\.|10\.0\.2\.2/.test(API_URL);
