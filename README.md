# busy-backend (Node.js + Express + MongoDB)

100% Free-tier backend for `busy_flutter_clone` designed for **MongoDB Atlas (M0 Free)** + **Render.com (Free Web Service)**.

## 1. Local Setup
```bash
cd busy-backend
npm install
cp .env.example .env
# Set MONGO_URI and JWT_SECRET in .env (never commit .env to GitHub)
npm run dev
```

## 2. MongoDB Atlas Configuration
- **Cluster Host:** `cluster0.njrovrf.mongodb.net`
- **Database Name:** `busy_clone`
- **Connection String Format:**
  ```text
  mongodb+srv://<DB_USER>:<DB_PASSWORD>@cluster0.njrovrf.mongodb.net/busy_clone?retryWrites=true&w=majority
  ```
- Under **Network Access** in MongoDB Atlas, allow `0.0.0.0/0` so Render.com can connect.

## 3. Free Deploy on Render.com (₹0 / No Credit Card)
1. Push `busy-backend/` to `https://github.com/cpflutter-pixel/busy-backend`.
2. Sign in to https://render.com with GitHub → **New +** → **Web Service**.
3. Select the `busy-backend` repository.
4. Set:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** `Free`
5. Add Environment Variables in Render Dashboard:
   - `MONGO_URI`: `mongodb+srv://<DB_USER>:<DB_PASSWORD>@cluster0.njrovrf.mongodb.net/busy_clone?retryWrites=true&w=majority`
   - `JWT_SECRET`: a long random secret string
   - `CORS_ORIGIN`: `*`
6. Deploy → copy your `https://<your-app>.onrender.com` URL and paste it in the Flutter app's **Settings → Agent or Cloud Base URL**.
