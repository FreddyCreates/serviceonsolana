FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build:wasm && npm run build:browser && npm test
ENV NODE_ENV=production
USER node
EXPOSE 8080
CMD ["npm","start"]
