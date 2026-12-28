FROM mcr.microsoft.com/playwright:v1.66.1-noble


COPY --from=oven/bun:1.5.0 /usr/local/bin/bun /usr/local/bin/bun
USER pwuser
WORKDIR /home/pwuser
COPY --chown=pwuser:pwuser package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY --chown=pwuser:pwuser . .

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=30s --start-period=5s --retries=3 \
  CMD bun -e "if (!(await fetch('http://localhost:3000/health/live')).ok) process.exit(1)"

CMD ["bun", "run", "src/app.ts"]
