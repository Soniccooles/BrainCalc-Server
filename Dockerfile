FROM denoland/deno:2.6.4
WORKDIR /app
COPY BrainCalcServer.ts .
RUN deno cache BrainCalcServer.ts
EXPOSE 8080
CMD ["run", "--allow-net", "--allow-read", "--allow-write=/app/data", "--allow-env", "BrainCalcServer.ts"]