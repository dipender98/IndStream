FROM node:20-alpine
WORKDIR /app
COPY proxy/server.js ./server.js
ENV PORT=3128
EXPOSE 3128
CMD ["node", "server.js"]
