FROM golang:1.27 AS gosu
RUN git clone --depth 1 --branch 1.19 https://github.com/tianon/gosu.git /src \
 && cd /src \
 && go get golang.org/x/sys@latest && go mod tidy \
 && CGO_ENABLED=0 go build -trimpath -ldflags='-d -w' -o /out/gosu .

FROM node:22-alpine AS jsyaml
RUN npm install --prefix /tmp/j --no-audit --no-fund js-yaml@3.15.3

FROM mongo:7
COPY --from=gosu /out/gosu /usr/local/bin/gosu
RUN rm -rf /opt/js-yaml
COPY --from=jsyaml /tmp/j/node_modules/js-yaml /opt/js-yaml
RUN gosu --version && gosu nobody true
