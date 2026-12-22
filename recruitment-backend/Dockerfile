# שלב 1: בנייה. כולל תלויות פיתוח (tsc, ts-node), ולכן משמש גם להרצת ה-seed
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# שלב 2: הרצה. רק תלויות ייצור והקוד המקומפל, בלי קוד מקור וכלי פיתוח
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
# apk upgrade: מעדכן חבילות מערכת (openssl, zlib, busybox) גם אם תמונת הבסיס במטמון ישנה
# אחרי ההתקנה מוחקים את npm עצמו: הוא לא נדרש להרצה, והתלויות שלו (tar, pacote, sigstore, cross-spawn) מופיעות בסריקות אבטחה
RUN apk upgrade --no-cache \
    && npm ci --omit=dev && npm cache clean --force \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /app/dist ./dist
# תיקיית ההעלאות של קבוצה ב׳ שייכת ל-node, כדי שה-volume שמחובר אליה יקבל את אותה בעלות
RUN mkdir -p /app/uploads && chown node:node /app/uploads
EXPOSE 5000
USER node
CMD ["node", "dist/index.js"]
