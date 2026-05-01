# Stage 1: Build the application
FROM node:20 AS builder

WORKDIR /app

COPY package*.json ./

RUN npm install

COPY . .

RUN apt-get update -y && apt-get install -y openssl
# RUN git clone https://github.com/meshtastic/protobufs.git src/protobufs

# Stage 2: Create the final image
FROM node:20-slim

ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION

WORKDIR /app

RUN npm install -g tsx

COPY --from=builder /app /app

CMD ["sh", "-c", "npx prisma generate && npx prisma migrate deploy && tsx index.ts"]

