const { spawn } = require("node:child_process");
const path = require("node:path");
const { S3Client, PutBucketCorsCommand } = require("@aws-sdk/client-s3");
const { DynamoDBClient, ListTablesCommand } = require("@aws-sdk/client-dynamodb");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const spawnCommand = (command, args, options = {}) => {
  const child = spawn(command, args, {
    stdio: "inherit",
    shell: false,
    ...options,
  });

  child.on("error", (error) => {
    console.error(error);
    process.exit(1);
  });

  return child;
};

const waitForDynamoDbLocal = async (timeoutMs = 60000) => {
  const startedAt = Date.now();
  const dynamoClient = new DynamoDBClient({
    region: process.env.DYNAMODB_REGION || "us-east-1",
    endpoint: process.env.DYNAMODB_ENDPOINT || "http://localhost:8000",
    credentials: {
      accessKeyId: process.env.DYNAMODB_ACCESS_KEY_ID || "fake",
      secretAccessKey: process.env.DYNAMODB_SECRET_ACCESS_KEY || "fake",
    },
  });

  while (Date.now() - startedAt < timeoutMs) {
    try {
      await dynamoClient.send(new ListTablesCommand({ Limit: 1 }));
      return true;
    } catch {
      // keep waiting
    }

    await wait(1000);
  }

  return false;
};

const applyLocalS3Cors = async (timeoutMs = 60000) => {
  console.log("CORS S3 local aplicado nativamente mediante cors.xml");
  return true;
};

const runTableBootstrap = async () => {
  const bootstrapScript = path.resolve(__dirname, "crearTablas.js");
  await new Promise((resolve, reject) => {
    const child = spawnCommand(process.execPath, [bootstrapScript]);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`crearTablas.js exited with code ${code}`));
      }
    });
  });
};

const killPortIfInUse = (port) => {
  try {
    if (process.platform === "win32") {
      const { execSync } = require("node:child_process");
      execSync(`for /f "tokens=5" %a in ('netstat -aon ^| findstr :${port} ^| findstr LISTENING') do taskkill /f /pid %a`, { stdio: "ignore" });
    }
  } catch {
    // Ignore if port not bound
  }
};

const main = async () => {
  killPortIfInUse(4569);
  killPortIfInUse(4000);

  const serverless = spawnCommand("npx", ["serverless", "offline", "start", "--stage", "dev", "--host", "0.0.0.0"], {
    shell: process.platform === "win32",
  });

  process.on("SIGINT", () => serverless.kill("SIGINT"));
  process.on("SIGTERM", () => serverless.kill("SIGTERM"));

  const ready = await waitForDynamoDbLocal();
  if (!ready) {
    console.error("DynamoDB Local no quedo listo a tiempo.");
    process.exitCode = 1;
    return;
  }

  await runTableBootstrap();

  const s3CorsReady = await applyLocalS3Cors();
  if (!s3CorsReady) {
    console.error("No se pudo aplicar CORS al bucket S3 local.");
  }

  serverless.on("exit", (code) => {
    process.exit(code ?? 0);
  });
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
