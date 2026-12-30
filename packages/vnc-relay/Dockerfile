# Minimal TCP relay for KasmVNC (host 127.0.0.1 → session on internal network).
FROM alpine:3.21
RUN apk add --no-cache socat \
  && adduser -D -u 1000 -g 1000 relay
USER relay
ENTRYPOINT ["/usr/bin/socat"]
CMD ["-h"]