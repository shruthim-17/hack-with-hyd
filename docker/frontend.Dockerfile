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
COPY frontend frontend
RUN npm run build -w @phoenix/shared && npm run build -w @phoenix/frontend

FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
