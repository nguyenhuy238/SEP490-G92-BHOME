FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /source
COPY global.json Directory.Build.targets ./
COPY src/backend/ src/backend/
COPY packages/client-core/src/errorMessages.json packages/client-core/src/errorMessages.json
COPY src/digital-signing/ src/digital-signing/
COPY docs/database/ docs/database/
COPY docs/mau-hop-dong-thue-nha-tro-ngan-gon.docx docs/
COPY docs/contract-templates/main-traditional-source.docx docs/contract-templates/
RUN dotnet restore src/backend/BHome.Api/BHome.Api.csproj
RUN dotnet publish src/backend/BHome.Api/BHome.Api.csproj -c Release --no-restore -o /app

FROM mcr.microsoft.com/dotnet/aspnet:8.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app ./
ENV ASPNETCORE_HTTP_PORTS=8080
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "BHome.Api.dll"]
