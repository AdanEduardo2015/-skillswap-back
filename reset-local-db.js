const { DynamoDBClient, ListTablesCommand, DeleteTableCommand } = require("@aws-sdk/client-dynamodb");
const { spawn } = require("node:child_process");
const path = require("node:path");

const client = new DynamoDBClient({
  region: "us-east-1",
  endpoint: "http://localhost:8000",
  credentials: {
    accessKeyId: "fake",
    secretAccessKey: "fake"
  }
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const run = async () => {
  console.log("🧹 Iniciando limpieza de base de datos local...");
  try {
    const { TableNames } = await client.send(new ListTablesCommand({}));
    if (TableNames && TableNames.length > 0) {
      for (const tableName of TableNames) {
        console.log(`🗑️ Eliminando tabla: ${tableName}`);
        try {
          await client.send(new DeleteTableCommand({ TableName: tableName }));
        } catch (err) {
          console.error(`Error eliminando tabla ${tableName}:`, err.message);
        }
      }
      console.log("⏳ Esperando que se completen las eliminaciones...");
      await wait(3000);
    }

    console.log("🚀 Recreando tablas y aplicando seeds...");
    const bootstrapScript = path.resolve(__dirname, "crearTablas.js");
    const child = spawn(process.execPath, [bootstrapScript], { stdio: "inherit" });
    child.on("exit", (code) => {
      if (code === 0) {
        console.log("✅ Limpieza e inicializacion completada con exito.");
      } else {
        console.error("❌ Fallo crearTablas.js");
      }
    });
  } catch (error) {
    console.error("❌ Error limpiando base de datos local:", error);
  }
};

run();
