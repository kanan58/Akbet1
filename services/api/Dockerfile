FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build
# Migrations are NOT run here: this image only contains services/api (no db/migrations) and needs no DIRECT_URL.
# Apply them with `npm run migrate` (DIRECT_URL set) from the repo root checkout, or through Neon.
CMD ["node", "dist/index.js"]
