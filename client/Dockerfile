# Stage 1: Build
FROM docker.io/library/node:24-slim AS builder
WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci

# Copy source and build
COPY . .
RUN npm run build

# Stage 2: Serve with nginx
FROM docker.io/library/nginx:alpine
# Pick up Alpine security fixes released after the base image was built.
RUN apk upgrade --no-cache
# Copy the built static files
COPY --from=builder /app/build /usr/share/nginx/html
# Copy nginx configuration
COPY nginx.conf /etc/nginx/conf.d/default.conf
# Copy the content security policy the build wrote (csp.js)
COPY --from=builder /app/.svelte-kit/nginx/csp.conf /etc/nginx/swolemate/csp.conf
EXPOSE 2470

CMD ["nginx", "-g", "daemon off;"] 
