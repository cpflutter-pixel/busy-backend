# busy-backend (Node.js + Express + MongoDB)

100% Free-tier backend for `busy_flutter_clone` designed for **MongoDB Atlas (M0 Free)** + **Render.com (Free Web Service)**.

## 1. Local Setup
```bash
cd busy-backend
npm install
cp .env.example .env
# Set MONGO_URI and JWT_SECRET in .env
npm run dev
```

## 2. Free MongoDB Atlas Setup (₹0 / No Credit Card)
1. Sign up at https://www.mongodb.com/cloud/atlas and create a **Free M0 Cluster**.
2. Create a Database User & Password.
3. Under **Network Access**, add `0.0.0.0/0` so Render can connect.
4. Copy the connection string into `MONGO_URI`.

## 3. Free Deploy on Render.com (₹0 / No Credit Card)
1. Push `busy-backend/` to a GitHub repository.
2. Sign in to https://render.com with GitHub → **New +** → **Web Service**.
3. Select your repo (`Root Directory`: `busy-backend` if inside the same repo).
4. Set:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** `Free`
5. Add Environment Variables: `MONGO_URI`, `JWT_SECRET`.
6. Deploy → copy your `https://<your-app>.onrender.com` URL and paste it in the Flutter app's **Settings → Agent or Cloud Base URL**.
