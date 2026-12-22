# HandwerksPro — Produktion (Synology NAS / Docker)
# Schritt 12.1.1 laut Plan (HandwerkerSoftware_Plan.md): Projektgerüst + Docker Compose.
# Hinweis: Stack lokal auf der Entwicklungsmaschine gebaut und verifiziert
# (app + postgres + nginx); NAS-Deployment steht aus.

# ---- Build ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY frontend ./frontend
COPY public ./public
RUN npm run build

# ---- Runtime ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
EXPOSE 3000
CMD ["node", "dist/index.js"]
