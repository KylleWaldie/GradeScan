<p align="center">
  <img src="assets/images/GradeScanLogo.png" alt="GradeScan logo" width="120" />
</p>

<h1 align="center">GradeScan</h1>

<p align="center">
  Estimate the PSA grade of a Pokémon card from two phone photos, and keep track of your collection.
</p>

---

GradeScan is a mobile app built with Expo and React Native. Take a photo of the front of a raw (ungraded) card, and optionally the back. The app returns an estimated PSA grade from 1 to 10, a likely range, and scores for centering, corners, edges and surface.

With an account, you can also:

- **Add cards to a collection by scanning them.** The app reads the card, finds it in the catalog and asks you to confirm it's the right one before adding it.
- **Grade cards in your collection.** The photos and the estimate are saved to the card.
- **Track cards you send to PSA,** and report the real grade when they come back.
- **See prices:** the raw market price (TCGplayer) and what PSA slabs of the card are listed for on eBay, by grade.

> **GradeScan gives an estimate, not an official grade.** It is not affiliated with PSA (Professional Sports Authenticator).

## How it works

```
 Phone app (Expo)                     Backend (FastAPI on Hugging Face Spaces)
┌──────────────────┐                  ┌──────────────────────────────────────────────┐
│ Grade            │ ───────────────► │ /grade      image model + Claude Sonnet      │
│ Collection       │ ◄─────────────── │ /identify   Claude Haiku reads the card,     │
│ Account          │                  │             TCGdex finds it in the catalog   │
└────────┬─────────┘                  │ /collection cards, scans, PSA reports        │
         │ sign in                    │ /psa-prices eBay listings of PSA slabs       │
         ▼                            └──────┬──────────────┬──────────────┬─────────┘
   AWS Cognito  ◄── checks the login ────────┘              │              │
                                              AWS RDS (Postgres)     AWS S3 (photos)
```

### Grading

- **Image model:** three EfficientNet-B0 CNNs are averaged, then combined 50/50 with a PCA + random forest model. All of them were trained on photos of PSA-graded cards.
- **Claude Sonnet** (`claude-sonnet-5-6`): looks at both photos, then returns centering, corners, edges, surface and an overall grade as structured JSON. It runs at the same time as the image model.
- **Combined result:** the average of the two grades. The likely range covers both models' answers, plus or minus one grade.
- **Fallback:** if the Sonnet call fails, or a daily limit is reached, the backend returns the image model's grade on its own, with a wider range and a note explaining why.
- **Photo size:** the app shrinks photos to 2,000 pixels on the long side before uploading them, so a grade takes a few seconds even on mobile data.

### Adding a card ("scan to add")

1. **Claude Haiku** (`claude-haiku-5-5`) reads what's printed on the front: name, number, set size, year.
2. **[TCGdex](https://tcgdex.dev)**, a free Pokémon card database, is searched for matching cards, and each match is scored.
3. The app shows your photo next to the catalog image and asks **"Is this your card?"** If it isn't, you can pick another match, search by name, set and number, or add the card by hand.

Reprints that keep the original number (for example the 30th Classic Collection) can be identified as the original card. The confirm step and the set search are there to catch this.

### Slab prices

TCGdex only has raw prices, so PSA prices come from the **eBay Browse API**: current Buy It Now listings in the US. The backend makes one search per card, drops listings that aren't this card in a PSA slab (other graders, lots, Japanese copies, other printings, the wrong number), then shows the median price, the middle half of prices and the number of listings for each grade. Results are cached for 12 hours.

These are **asking prices**, not sold prices: eBay's sold-price API is only for approved partners.

### Accuracy

Tested on 200 photos of PSA-slabbed Pokémon cards (20 per grade, label cropped off):

| Setup | Exact grade | Within 1 grade | Average error |
|---|---|---|---|
| Image model alone (front) | 19.5% | 52.0% | 2.05 |
| Sonnet alone (front + back) | 21.5% | 56.5% | 1.55 |
| **Combined (what the app uses)** | **23.5%** | **64.0%** | **1.43** |

These numbers come from photos of cards in slabs. Accuracy on photos of raw cards has not been measured yet. The PSA grades users report will make that possible.

## Project structure

```
GradeScan/
├── app/                      # Expo Router screens
│   ├── _layout.tsx           # Root: login state, navigation
│   ├── (tabs)/
│   │   ├── index.tsx         # Grade: photos, upload, result
│   │   ├── collection.tsx    # Your cards, filtered by status
│   │   └── account.tsx       # Sign in/out, training consent, delete account
│   ├── sign-in.tsx           # Sign in, create account, verify email, reset password
│   ├── scan.tsx              # Add a card: photo, confirm, search
│   └── card/[id].tsx         # One card: grades, status, PSA report, prices, notes
├── components/ui.tsx         # Shared buttons, boxes, badges, card images
├── lib/
│   ├── api.ts                # Calls to the backend (adds the login token)
│   ├── auth.tsx              # Login state, token refresh
│   ├── cognito.ts            # Talks to AWS Cognito directly over HTTPS
│   ├── config.ts             # Backend address, Cognito IDs
│   ├── photos.ts             # Camera/gallery, photo shrinking
│   ├── storage.ts            # Encrypted storage on phones, localStorage on web
│   ├── theme.ts              # Colors
│   └── types.ts              # Shapes of the backend's answers
├── assets/images/            # App icon, splash and logo
├── API/                      # Backend deployed to Hugging Face Spaces
│   ├── main.py               # FastAPI app: /grade, /identify, /predict, health check
│   ├── collection.py         # /me, /collection, PSA reports, slab prices, catalog search
│   ├── auth.py               # Checks Cognito login tokens
│   ├── catalog.py            # TCGdex lookups and Haiku card reading
│   ├── prices.py             # eBay slab prices
│   ├── db.py                 # Postgres connection pool
│   ├── storage.py            # S3 photo storage
│   ├── uploads.py            # Checks uploaded images
│   ├── settings.py           # All settings, read from environment variables
│   ├── schema.sql            # Database tables
│   ├── scripts/test_cognito.py   # Sign up / sign in test against the real Cognito pool
│   ├── requirements.txt
│   └── Dockerfile
├── docker-compose.yml        # Local backend + Postgres + S3 stand-in
├── app.json                  # Expo app config
├── eas.json                  # EAS build profiles
└── package.json
```

The model files (`*.pt`, `*.pkl`) are not in this repo. They live in the `model/` folder of the Hugging Face Space.

## Running the app

**You need:** Node.js 20 or newer, and the **Expo Go** app on your phone.

```bash
npm install
npx expo start --tunnel
```

Scan the QR code with Expo Go. `--tunnel` connects your phone over the internet, so it works even if your phone and computer aren't on the same network or a firewall blocks the connection. After adding a package, start once with `--clear`.

To run it in a web browser instead:

```bash
npx expo start --web
```

The app uses **Expo SDK 58**. The version of Expo Go in the app stores only supports the newest SDK, so after an Expo release you may need to upgrade the project before Expo Go will open it:

```bash
npx expo install expo@^<new-version> && npx expo install --fix
```

The app talks to the Hugging Face Space by default. To use a local backend, set `EXPO_PUBLIC_API_URL` before starting Expo (Windows: `set EXPO_PUBLIC_API_URL=http://localhost:7860`). With a local backend, the Account tab shows a **dev login** button, so you can test without a Cognito account. The backend address and Cognito IDs are in `lib/config.ts`.

## Backend

The backend in `API/` is a FastAPI app deployed as a Docker Space on Hugging Face. Grading works on its own; accounts, photo storage and slab prices each switch on when their settings are present.

### Endpoints

| Method | Path | Login | Purpose |
|---|---|---|---|
| `GET` | `/` | — | Health check: models loaded, which features are on |
| `POST` | `/grade` | Optional | Grade a card. Multipart: `front` (required), `back` (optional), `card_id` (optional: save to that card) |
| `POST` | `/identify` | Optional | Read a card photo and return the top catalog matches |
| `POST` | `/predict` | — | Image model only (older endpoint) |
| `GET` | `/cards/search?q=&number=&set=` | — | Search the catalog |
| `GET` `PATCH` `DELETE` | `/me` | Yes | Account settings; delete the account, its cards and photos |
| `GET` `POST` | `/collection` | Yes | List cards; add a card (catalog ID or by hand, with photos) |
| `GET` `PATCH` `DELETE` | `/collection/{id}` | Yes | One card; change status, variant or notes; delete it |
| `POST` | `/collection/{id}/report` | Yes | Report the real PSA grade (cert number, grade, optional label photo) |
| `GET` | `/collection/{id}/psa-prices` | Yes | PSA slab prices by grade from eBay |

Logged-in requests send a Cognito access token as `Authorization: Bearer <token>`. Every query includes the user's ID, so one user can never see another user's cards. Interactive API docs are at `/docs` on the running server.

### Settings

Set these in the Space under **Settings → Variables and secrets**. Secrets are hidden; variables are visible to anyone.

| Name | Type | Needed for | Purpose |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | Secret | Sonnet grading, card reading | Without it, `/grade` uses the image model alone and `/identify` is off |
| `DATABASE_URL` | Secret | Accounts | Postgres connection string for the RDS database |
| `COGNITO_USER_POOL_ID` | Variable | Accounts | `us-east-2_…` |
| `COGNITO_CLIENT_ID` | Variable | Accounts | The app client ID (also in `lib/config.ts`) |
| `S3_BUCKET` | Variable | Photo storage | Bucket for card photos |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Secret | Photo storage, account deletion | The `gradescan-backend` IAM user |
| `AWS_REGION` | Variable | — | Default `us-east-2` |
| `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` | Secret | Slab prices | eBay developer app keys |
| `APP_KEY` | Secret | — | If set, requests must send it in an `X-App-Key` header |
| `DAILY_LIMIT` | Variable | — | Sonnet grades per user or device per day (default `20`) |
| `GLOBAL_DAILY_LIMIT` | Variable | — | Sonnet grades per day across all users (default `300`) |
| `IDENTIFY_DAILY_LIMIT` | Variable | — | Card reads per user or device per day (default `100`) |

The startup log shows which features are on, for example `Accounts: on, photo storage: on, slab prices: on`. Each grade also logs how long it took.

The daily counts are kept in memory and reset whenever the Space restarts. Also set a monthly spending limit in the Claude Console.

**Never put API keys in the app or in this repo.** The app only talks to the backend, and only the backend holds the keys. The Cognito IDs are the exception: they aren't secret, and the app needs them to sign in.

### AWS setup

| Service | What it's for |
|---|---|
| **Cognito** user pool | Sign up, sign in, email verification, password reset. The app client allows `USER_AUTH` with password. |
| **RDS** PostgreSQL | Users, cards, scans and PSA reports. Create the tables with `API/schema.sql`. |
| **S3** bucket | Card and label photos, under `users/<user id>/cards/<card id>/`. The app gets short-lived links. |
| **IAM** user | Lets the backend use the bucket: `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and `s3:ListBucket`. |

All of it is in `us-east-2` (Ohio).

### Running the backend locally with Docker

`docker-compose.yml` runs the backend with a local Postgres database (tables created from `schema.sql`) and S3Mock standing in for S3. Dev logins (`Bearer dev-<name>`) are allowed locally and refused on Hugging Face.

```bash
# from the repo root; .env holds ANTHROPIC_API_KEY, EBAY_CLIENT_ID and EBAY_CLIENT_SECRET
docker compose up -d --build
docker compose logs -f api
```

The model files are mounted from the folder in `MODEL_DIR_HOST` (see `docker-compose.yml`). The backend is then at `http://localhost:7860`.

To test a real sign up and sign in against Cognito:

```bash
docker compose exec -it api python scripts/test_cognito.py
```

### Running the backend without Docker

```bash
cd API
pip install -r requirements.txt
# put the model files in API/model/ (or point MODEL_DIR at them)
export ANTHROPIC_API_KEY=...        # optional
uvicorn main:app --port 7860
```

Without database settings, accounts are off and the grading endpoints work as before.

The `model/` folder needs these files:

```
cnn_efficientnet_b0.pt
cnn_efficientnet_b0_v2.pt
cnn_efficientnet_b0_v3.pt
rf_model_v2.pkl
model_metadata_v2.json
```

`scikit-learn` must stay at the version that saved `rf_model_v2.pkl` (currently 1.6.1).

### Deploying

Upload any changed files from `API/` (everything except `schema.sql`, `scripts/` and `.dockerignore`), plus the files in `model/` if they changed, to the Space's **Files** tab. The Space rebuilds on every commit; watch the **Logs** tab until it says the app is running.

Database changes are applied by hand: run `schema.sql` against RDS. It only adds what's missing, so it's safe to run again.

## Building for release

Builds run on Expo's servers with [EAS](https://docs.expo.dev/build/introduction/):

```bash
# Installable APK for testing on a phone
npx eas build -p android --profile preview

# Play Store bundle (.aab)
npx eas build -p android --profile production
```

## Cost

- **Grading:** about **$0.008** per grade with Sonnet (front + back photos). The image model runs on the Space's free CPU.
- **Adding a card:** one Haiku call, a fraction of a cent.
- **Catalog and slab prices:** TCGdex and the eBay Browse API are free. eBay allows 5,000 searches a day.
- **AWS:** Cognito, a small RDS instance and S3 are within or close to the free tier at this size.

## Privacy

- **Guests:** card photos are sent to the GradeScan backend and to Anthropic's API to be graded. They aren't saved.
- **Signed-in users:** photos of cards in the collection, and of PSA labels, are saved in S3 and can only be opened by their owner through short-lived links. Deleting a card deletes its photos; deleting the account deletes all cards, photos and the login.
- **Training:** photos and reported grades are only used to improve the model if the user turns on "Help improve grading" in the Account tab. It's off by default.
- Users must confirm they are 13 or older when creating an account.

Mention all of this in the app's privacy policy and store listing.

## Roadmap

- [ ] Measure accuracy on photos of raw cards, using the PSA grades users report
- [ ] Tell reprints (30th Classic Collection, Celebrations) apart from the original card when scanning
- [ ] Check reported PSA grades against PSA's cert lookup
- [ ] Keep the guest device ID when the app restarts, so the daily limit can't be reset by reopening the app
- [ ] Train a new front + back image model on about 11,000 card pairs
- [ ] Support One Piece cards
