FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY assets ./assets
COPY index.js ./index.js
ENV PORT=8080
EXPOSE 8080
CMD ["node", "index.js"]