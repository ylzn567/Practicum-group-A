# שלב 1: בניית האתר הסטטי
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# עד שההתחברות (קבוצה ג׳) מוכנה, האתר נפתח ישר ברשימת המשרות. להחזרת מסך הכניסה: --build-arg VITE_SKIP_AUTH=false
ARG VITE_SKIP_AUTH=true
ENV VITE_SKIP_AUTH=$VITE_SKIP_AUTH
RUN npm run build

# שלב 2: nginx מגיש את האתר, ומעביר /api לבאקאנד (במקום ה-proxy של vite בפיתוח)
# nginx 1.27 על Alpine 3.21 כבר לא מקבל עדכוני אבטחה; 1.30 היא הגרסה היציבה הנוכחית
FROM nginx:1.30-alpine
# מעדכן חבילות מערכת (zlib, busybox וכו') לגרסאות המתוקנות האחרונות של Alpine
RUN apk upgrade --no-cache
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
