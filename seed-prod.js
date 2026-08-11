const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");
const fs = require("node:fs");
const path = require("node:path");

const client = new DynamoDBClient({ region: "us-east-1" });
const docClient = DynamoDBDocumentClient.from(client);

const tableName = "skillswap-categories-prod";

const run = async () => {
  console.log(`🧹 Iniciando seed de categorias en produccion (${tableName})...`);
  try {
    const seedPath = path.resolve(__dirname, "src", "seeds", "categories.json");
    if (!fs.existsSync(seedPath)) {
      console.error("No se encontro categories.json");
      return;
    }

    const items = JSON.parse(fs.readFileSync(seedPath, "utf8"));
    let inserted = 0;

    for (const item of items) {
      await docClient.send(new PutCommand({
        TableName: tableName,
        Item: item
      }));
      inserted++;
    }

    console.log(`✅ Seed aplicado con exito. Categorias insertadas: ${inserted}`);
  } catch (error) {
    console.error("❌ Error aplicando seed:", error);
  }
};

run();
