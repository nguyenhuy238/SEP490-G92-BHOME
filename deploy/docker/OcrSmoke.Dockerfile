FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /source
COPY global.json Directory.Build.targets ./
COPY src/backend/ src/backend/
COPY packages/client-core/src/errorMessages.json packages/client-core/src/errorMessages.json
COPY docs/database/ docs/database/
COPY docs/mau-hop-dong-thue-nha-tro-ngan-gon.docx docs/
COPY docs/contract-templates/main-traditional-source.docx docs/contract-templates/
COPY src/digital-signing/Directory.Build.props src/digital-signing/
COPY src/digital-signing/BHome.DigitalSigning.Domain/ src/digital-signing/BHome.DigitalSigning.Domain/
COPY src/digital-signing/BHome.DigitalSigning.Application/ src/digital-signing/BHome.DigitalSigning.Application/
COPY src/digital-signing/BHome.DigitalSigning.MySign/ src/digital-signing/BHome.DigitalSigning.MySign/
COPY src/digital-signing/BHome.DigitalSigning.Infrastructure/ src/digital-signing/BHome.DigitalSigning.Infrastructure/
COPY tools/BHome.OcrSmoke/ tools/BHome.OcrSmoke/
RUN dotnet publish tools/BHome.OcrSmoke/BHome.OcrSmoke.csproj -c Release -r linux-x64 --self-contained false -o /app

FROM mcr.microsoft.com/dotnet/aspnet:8.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app ./
COPY tests/fixtures/ocr/ /fixtures/
USER $APP_UID
ENTRYPOINT ["dotnet", "BHome.OcrSmoke.dll", "/models", "/fixtures"]
