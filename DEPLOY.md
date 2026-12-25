# Deploying BANGLA BOOK Globally (Live for All Users)

## Step 1: Push to GitHub
```powershell
cd C:\Users\1\.gemini\antigravity\scratch\bangla-book
git init
git add .
git commit -m "Initial BANGLA BOOK global release"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/bangla-book.git
git push -u origin main
```

## Step 2: Deploy on Render.com (or Railway.app)
1. Go to https://render.com → **New + → Blueprint** (or **Web Service**).
2. Connect your `bangla-book` GitHub repository — Render automatically reads `render.yaml`.
3. Set Environment Variables in Render:
   - `ADMIN_PASSWORD` = your Admin password
   - `MASTER_DRIVE_FOLDER_ID` = `1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi`
   - `GOOGLE_SERVICE_ACCOUNT_JSON` = *(optional, paste contents of your Google Service Account JSON key to auto-sync all users' data directly to Google Drive!)*
4. Click **Deploy** — you get a live global HTTPS URL immediately, and you can connect a custom domain like `book.massbd.org` under **Settings → Custom Domains**.

## Step 3: Enable Automatic Server-Side Google Drive Sync (Optional)
1. In Google Cloud Console, enable **Google Drive API** and create a **Service Account** → download its JSON key.
2. Share your Google Drive folder (`https://drive.google.com/drive/folders/1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi`) with the Service Account's `client_email` as **Editor**.
3. Place the key file as `service-account.json` inside `bangla-book/` (for PC) or paste its JSON into `GOOGLE_SERVICE_ACCOUNT_JSON` on Render/Railway.
4. Every post, signup, comment, BDT/USD approval, and uploaded file will automatically sync to `USER DATA.json` + `USER DATA - media` inside your Google Drive folder!

## Step 4: How to Push Updates Later
Whenever you make changes here on your PC:
```powershell
git add .
git commit -m "Update BANGLA BOOK"
git push
```
Render/Railway automatically redeploys in ~30 seconds and all users worldwide see your update live!
