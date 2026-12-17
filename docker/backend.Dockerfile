FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY demo-app/package.json demo-app/
COPY monitoring-agent/package.json monitoring-agent/
RUN npm ci --ignore-scripts
COPY tsconfig.base.json ./
COPY shared shared
COPY backend backend
RUN npm run build -w @phoenix/shared && npm run build -w @phoenix/backend

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/shared/package.json shared/
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/backend/package.json backend/
COPY --from=build /app/backend/dist backend/dist
USER node
EXPOSE 4000
CMD ["node", "backend/dist/server.js"]
