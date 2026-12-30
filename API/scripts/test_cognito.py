"""
Sign in with a real Cognito account and test the backend with a real login token.

Run it in your own terminal, from the GradeScan folder, while Docker is running:
    docker compose exec -it api python scripts/test_cognito.py

Your password is typed privately (nothing shows) and only goes to AWS Cognito.
"""
import getpass
import os

import boto3
import httpx

REGION = os.environ.get("AWS_REGION", "us-east-2")
CLIENT_ID = os.environ["COGNITO_CLIENT_ID"]
API = "http://localhost:7860"
cognito = boto3.client("cognito-idp", region_name=REGION,
                       aws_access_key_id="unused", aws_secret_access_key="unused")  # these calls need no AWS keys


def sign_up(email: str, password: str):
    cognito.sign_up(ClientId=CLIENT_ID, Username=email, Password=password,
                    UserAttributes=[{"Name": "email", "Value": email}])
    code = input("Cognito emailed you a verification code. Enter it: ").strip()
    cognito.confirm_sign_up(ClientId=CLIENT_ID, Username=email, ConfirmationCode=code)
    print("Account confirmed.")


def sign_in(email: str, password: str) -> str:
    """Returns the access token: the thing the app will send to the backend."""
    r = cognito.initiate_auth(ClientId=CLIENT_ID, AuthFlow="USER_AUTH",
                              AuthParameters={"USERNAME": email, "PREFERRED_CHALLENGE": "PASSWORD", "PASSWORD": password})
    while "AuthenticationResult" not in r:
        challenge = r["ChallengeName"]
        if challenge == "SELECT_CHALLENGE":
            answer = {"ANSWER": "PASSWORD", "PASSWORD": password}
        elif challenge == "NEW_PASSWORD_REQUIRED":       # accounts created in the AWS console
            answer = {"NEW_PASSWORD": getpass.getpass("Choose a new password: ")}
        elif challenge in ("EMAIL_OTP", "SMS_OTP"):
            answer = {f"{challenge}_CODE": input("Enter the code Cognito sent you: ").strip()}
        else:
            raise SystemExit(f"Sign-in needs a step this script doesn't handle: {challenge}")
        r = cognito.respond_to_auth_challenge(ClientId=CLIENT_ID, ChallengeName=challenge, Session=r["Session"],
                                              ChallengeResponses={"USERNAME": email, **answer})
    return r["AuthenticationResult"]["AccessToken"]


def show(label, r):
    print(f"{label}: {r.status_code} {r.text[:200]}")


email = input("Email: ").strip()
if input("Is this a new account? (y/N): ").strip().lower() == "y":
    sign_up(email, getpass.getpass("Choose a password: "))
token = sign_in(email, getpass.getpass("Password: "))
print(f"\nSigned in. Got an access token ({len(token)} characters).\n")

api = httpx.Client(base_url=API, timeout=60, headers={"Authorization": f"Bearer {token}"})
show("GET /me (your id is your Cognito 'sub')", api.get("/me"))
show("PATCH /me consent on", api.patch("/me", json={"consent_training": True}))
show("POST /collection (Celebi, Triumphant)", api.post("/collection", data={"catalog_id": "hgss4-92"}))
r = api.get("/collection")
print(f"GET /collection: {r.status_code}, {len(r.json())} card(s)")
show("Tampered token is rejected", httpx.get(f"{API}/me", headers={"Authorization": f"Bearer {token[:-4]}AAAA"}))

if input("\nDelete this test account now (its data AND the Cognito login)? (y/N): ").strip().lower() == "y":
    show("DELETE /me", api.delete("/me"))
    try:
        sign_in(email, getpass.getpass("Password again, to confirm the login is gone: "))
        print("The login still works: Cognito did NOT delete it.")
    except cognito.exceptions.UserNotFoundException:
        print("Login is gone: Cognito deleted the account.")
    except cognito.exceptions.NotAuthorizedException as e:
        print(f"Sign-in refused: {e}")
