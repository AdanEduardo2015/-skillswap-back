const { DynamoDBClient, ListTablesCommand, ScanCommand, DeleteItemCommand, DescribeTableCommand } = require("@aws-sdk/client-dynamodb");

const client = new DynamoDBClient({ region: "us-east-1" });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const run = async () => {
  console.log("🧹 Iniciando limpieza de DATOS en las tablas de produccion...");
  try {
    const { TableNames } = await client.send(new ListTablesCommand({}));
    const prodTables = TableNames.filter(t => t.includes("skillswap") && t.includes("prod"));
    
    if (prodTables.length === 0) {
      console.log("No se encontraron tablas de produccion.");
      return;
    }

    for (const tableName of prodTables) {
      console.log(`\n🔍 Analizando tabla: ${tableName}`);
      
      // Get the key schema to know what to delete
      const desc = await client.send(new DescribeTableCommand({ TableName: tableName }));
      const keySchema = desc.Table.KeySchema;
      
      let lastEvaluatedKey = undefined;
      let totalDeleted = 0;

      do {
        const scanRes = await client.send(new ScanCommand({
          TableName: tableName,
          ExclusiveStartKey: lastEvaluatedKey,
          ProjectionExpression: keySchema.map(k => `#${k.AttributeName}`).join(', '),
          ExpressionAttributeNames: keySchema.reduce((acc, k) => {
            acc[`#${k.AttributeName}`] = k.AttributeName;
            return acc;
          }, {})
        }));

        const items = scanRes.Items || [];
        for (const item of items) {
          const key = {};
          for (const k of keySchema) {
            key[k.AttributeName] = item[k.AttributeName];
          }
          
          await client.send(new DeleteItemCommand({
            TableName: tableName,
            Key: key
          }));
          totalDeleted++;
        }
        
        lastEvaluatedKey = scanRes.LastEvaluatedKey;
      } while (lastEvaluatedKey);

      console.log(`✅ Se eliminaron ${totalDeleted} registros de ${tableName}`);
    }

    console.log("\n🎉 Limpieza de datos completada con exito.");
  } catch (error) {
    console.error("❌ Error limpiando base de datos:", error);
  }
};

run();
