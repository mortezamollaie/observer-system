ARG IMAGE_REGISTRY=docker.io/library

FROM ${IMAGE_REGISTRY}/node:22-alpine AS build
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /app
COPY package*.json ./
RUN npm ci --registry="$NPM_REGISTRY"
COPY . .
RUN npm run build

FROM ${IMAGE_REGISTRY}/nginx:1.30.5-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY nginx-main.conf /etc/nginx/nginx.conf
USER nginx
EXPOSE 8080
