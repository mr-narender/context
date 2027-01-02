# The docs server with every library already inside. No volume, no download at run time.
# PREVIOUS: an earlier image of this server. Its unchanged libraries are used again, not downloaded.
ARG PREVIOUS=node:22-bookworm-slim
FROM ${PREVIOUS} AS previous

FROM node:22-bookworm@sha256:43ec2f95b8038531965a53e6f0ac513eaf732ca2e94684e3f68f8720884201a7 AS build
WORKDIR /app
COPY . .
RUN corepack enable \
  && pnpm install --frozen-lockfile \
  && pnpm build \
  && pnpm --filter @neuledge/context deploy --prod --legacy /deploy
# Change DOCS_DATE to look for new documentation again.
ARG DOCS_DATE
RUN --mount=type=bind,from=previous,target=/previous echo "docs of ${DOCS_DATE}" \
  && pnpm --filter @neuledge/registry registry build-all --output /packages --allow-failures 10 \
    --previous /previous/data/.context/packages

FROM node:22-bookworm-slim
ENV HOME=/data NODE_ENV=production
WORKDIR /app
COPY --from=build /deploy ./
COPY --from=build /packages /data/.context/packages
COPY hosted/serve.sh /serve.sh
USER 10001:10001
EXPOSE 8080
CMD ["sh", "/serve.sh"]
