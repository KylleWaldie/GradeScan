<p align="center">
  <img src="assets/images/GradeScanLogo.png" alt="GradeScan logo" width="120" />
</p>

<h1 align="center">GradeScan</h1>

<p align="center">
  Estimate the PSA grade of a Pokémon card from two phone photos.
</p>

---

GradeScan is a mobile app built with Expo and React Native. Take a photo of the front of a raw (ungraded) card, and optionally the back. The app returns an estimated PSA grade from 1 to 10, a likely range, and scores for centering, corners, edges and surface.

> **GradeScan gives an estimate, not an official grade.** It is not affiliated with PSA (Professional Sports Authenticator).

## How it works

```
 Phone app (Expo)                     Backend (FastAPI on Hugging Face Spaces)
┌──────────────────┐   front + back   ┌───────────────────────────────────────────┐
│ Camera / gallery │ ───────────────► │ 1. Image model grades the front           │
│ Result screen    │ ◄─────────────── │    3 EfficientNet-B0 CNNs + random forest │
└──────────────────┘  grade, range,   │ 2. Claude Sonnet grades front + back      │
                      subscores       │    and scores the four subscores          │
                                      │ 3. The two grades are averaged            │
                                      └───────────────────────────────────────────┘
```

- **Image model:** three EfficientNet-B0 CNNs are averaged, then combined 50/50 with a PCA + random forest model. All of them were trained on photos of PSA-graded cards.
- **Claude Sonnet** (`claude-sonnet-5-6`): looks at both photos, then returns centering, corners, edges, surface and an overall grade as structured JSON.
- **Combined result:** the average of the two grades. The likely range covers both models' answers, plus or minus one grade.
- **Fallback:** if the Sonnet call fails, or a daily limit is reached, the backend returns the image model's grade on its own, with a wider range and a note explaining why.

### Accuracy

Tested on 200 photos of PSA-slabbed Pokémon cards (20 per grade, label cropped off):

| Setup | Exact grade | Within 1 grade | Average error |
|---|---|---|---|
| Image model alone (front) | 19.5% | 52.0% | 2.05 |
| Sonnet alone (front + back) | 21.5% | 56.5% | 1.55 |
| **Combined (what the app uses)** | **23.5%** | **64.0%** | **1.43** |

These numbers come from photos of cards in slabs. Accuracy on photos of raw cards has not been measured yet.

## Project structure

```
GradeScan/
├── app/                  # Expo Router screens
│   ├── _layout.tsx
│   └── (tabs)/
│       ├── _layout.tsx
│       └── index.tsx     # The grading screen: photos, upload, result
├── assets/images/        # App icon, splash and logo
├── API/                  # Backend deployed to Hugging Face Spaces
│   ├── main.py           # FastAPI app: /grade, /predict, health check
│   ├── requirements.txt
│   └── Dockerfile
├── app.json              # Expo app config
├── eas.json              # EAS build profiles
└── package.json
```

The model files (`*.pt`, `*.pkl`) are not in this repo. They live in the `model/` folder of the Hugging Face Space.

## Running the app

**You need:** Node.js 20 or newer, and the **Expo Go** app on your phone.

```bash
npm install
npx expo start --tunnel
```

Scan the QR code with Expo Go. `--tunnel` connects your phone over the internet, so it works even if your phone and computer aren't on the same network or a firewall blocks the connection.

To run it in a web browser instead:

```bash
npx expo start --web
```

The app uses **Expo SDK 58**. The version of Expo Go in the app stores only supports the newest SDK, so after an Expo release you may need to upgrade the project before Expo Go will open it:

```bash
npx expo install expo@^<new-version> && npx expo install --fix
```

The address of the grading server is set by `API_URL` at the top of `app/(tabs)/index.tsx`.

## Backend

The backend in `API/` is a FastAPI app deployed as a Docker Space on Hugging Face.

### Endpoints

| Method | Path | Body | Returns |
|---|---|---|---|
| `GET` | `/` | — | Health check: whether the models are loaded and Sonnet is set up |
| `POST` | `/grade` | multipart: `front` (required), `back` (optional) | `grade`, `grade_low`, `grade_high`, `model_grade`, `sonnet_grade`, `subscores`, `note` |
| `POST` | `/predict` | multipart: `file` | Image model only: grade and probabilities (older endpoint) |

Interactive API docs are at `/docs` on the running server.

### Settings

Set these in the Space under **Settings → Variables and secrets**:

| Name | Type | Required | Default | Purpose |
|---|---|---|---|---|
| `ANTHROPIC_API_KEY` | Secret | Yes, for Sonnet | — | Lets the backend call Claude. Without it, `/grade` uses the image model alone. |
| `APP_KEY` | Secret | No | unset | If set, requests must send it in an `X-App-Key` header |
| `DAILY_LIMIT` | Variable | No | `20` | Sonnet grades per device per day |
| `GLOBAL_DAILY_LIMIT` | Variable | No | `300` | Sonnet grades per day across all users |

The daily counts are kept in memory and reset whenever the Space restarts. Also set a monthly spending limit in the Claude Console.

**Never put API keys in the app or in this repo.** The app only talks to the backend, and only the backend holds the keys.

### Running the backend locally

```bash
cd API
pip install -r requirements.txt
# put the model files in API/model/ (or point MODEL_DIR at them)
export ANTHROPIC_API_KEY=...        # optional
uvicorn main:app --port 7860
```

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

Upload any changed files (`main.py`, `requirements.txt`, the files in `model/`) to the Space's **Files** tab. The Space rebuilds on every commit; watch the **Logs** tab until it says the app is running.

## Building for release

Builds run on Expo's servers with [EAS](https://docs.expo.dev/build/introduction/):

```bash
# Installable APK for testing on a phone
npx eas build -p android --profile preview

# Play Store bundle (.aab)
npx eas build -p android --profile production
```

## Cost

Each grade with Sonnet costs about **$0.008** in API usage (front + back photos). The image model runs on the Space's free CPU.

## Privacy

Card photos are sent to the GradeScan backend and to Anthropic's API to be graded. Neither the app nor the backend saves them. Mention this in the app's privacy policy and store listing.

## Roadmap

- [ ] Measure accuracy on photos of raw cards with known grades
- [ ] Keep the device ID when the app restarts, so the daily limit can't be reset by reopening the app
- [ ] Train a new front + back image model on about 11,000 card pairs
- [ ] Support One Piece cards
