FROM node:20-alpine

WORKDIR /app

COPY package.json /app/package.json
COPY apps/web/package.json /app/apps/web/package.json
COPY packages/protocol/package.json /app/packages/protocol/package.json
COPY packages/live2d/package.json /app/packages/live2d/package.json

RUN npm install

COPY apps/web /app/apps/web
COPY packages/protocol /app/packages/protocol
COPY packages/live2d /app/packages/live2d

EXPOSE 3000
CMD ["npm", "-w", "apps/web", "run", "dev", "--", "--hostname", "0.0.0.0", "--port", "3000"]

