const { DynamoDBClient, CreateTableCommand, DescribeTableCommand } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");
const fs = require("node:fs");
const path = require("node:path");

const client = new DynamoDBClient({
  region: "us-east-1",
  endpoint: "http://localhost:8000",
  credentials: {
    accessKeyId: "fake",
    secretAccessKey: "fake"
  }
});
const docClient = DynamoDBDocumentClient.from(client);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 🔹 Helper para crear tablas
const createTable = async (params) => {
  try {
    const data = await client.send(new CreateTableCommand(params));
    console.log(`✅ Tabla creada: ${params.TableName}`);
  } catch (error) {
    if (error.name === "ResourceInUseException") {
      console.log(`⚠️ Ya existe: ${params.TableName}`);
    } else {
      console.error(`❌ Error en ${params.TableName}:`, error);
    }
  }
};

const waitForTable = async (TableName) => {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const { Table } = await client.send(new DescribeTableCommand({ TableName }));
      if (Table?.TableStatus === "ACTIVE") return;
    } catch {
      // La tabla puede tardar unos instantes en estar disponible en DynamoDB local.
    }

    await wait(500);
  }
};

const project = process.env.PROJECT_NAME || "skillswap";
const env = process.env.STAGE || "dev";

// 🔹 TODAS LAS TABLAS
const tables = [

  // USERS
  {
    TableName: `${project}-users-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "email", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "email", AttributeType: "S" }]
  },

  // PUBLICATIONS
  {
    TableName: `${project}-publications-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [
      { AttributeName: "id", AttributeType: "S" },
      { AttributeName: "createdAt", AttributeType: "S" },
      { AttributeName: "categoryId", AttributeType: "S" },
      { AttributeName: "creatorEmail", AttributeType: "S" },
      { AttributeName: "status", AttributeType: "S" },
      { AttributeName: "viewsCount", AttributeType: "N" },
      { AttributeName: "ratingAvg", AttributeType: "N" },
      { AttributeName: "savedCount", AttributeType: "N" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "CreatedAtIndex",
        KeySchema: [
          { AttributeName: "id", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "StatusCreatedAtIndex",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "StatusViewsIndex",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "viewsCount", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "StatusRatingIndex",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "ratingAvg", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "StatusSavedIndex",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "savedCount", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "CategoryCreatedAtIndex",
        KeySchema: [
          { AttributeName: "categoryId", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "CreatorCreatedAtIndex",
        KeySchema: [
          { AttributeName: "creatorEmail", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },

  // COMMENTS
  {
    TableName: `${project}-comments-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [
      { AttributeName: "id", AttributeType: "S" },
      { AttributeName: "publicationId", AttributeType: "S" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "PublicationIndex",
        KeySchema: [{ AttributeName: "publicationId", KeyType: "HASH" }],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },

  // LIKES
  {
    TableName: `${project}-likes-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [
      { AttributeName: "targetId", KeyType: "HASH" },
      { AttributeName: "email", KeyType: "RANGE" }
    ],
    AttributeDefinitions: [
      { AttributeName: "targetId", AttributeType: "S" },
      { AttributeName: "email", AttributeType: "S" }
    ]
  },

  // FOLLOWS
  {
    TableName: `${project}-follows-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [
      { AttributeName: "followerEmail", KeyType: "HASH" },
      { AttributeName: "creatorEmail", KeyType: "RANGE" }
    ],
    AttributeDefinitions: [
      { AttributeName: "followerEmail", AttributeType: "S" },
      { AttributeName: "creatorEmail", AttributeType: "S" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "CreatorIndex",
        KeySchema: [
          { AttributeName: "creatorEmail", KeyType: "HASH" },
          { AttributeName: "followerEmail", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },

  // SAVED PUBLICATIONS
  {
    TableName: `${project}-saved-publications-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [
      { AttributeName: "email", KeyType: "HASH" },
      { AttributeName: "publicationId", KeyType: "RANGE" }
    ],
    AttributeDefinitions: [
      { AttributeName: "email", AttributeType: "S" },
      { AttributeName: "publicationId", AttributeType: "S" }
    ]
  },

  // PUBLICATION VIEWS
  {
    TableName: `${project}-publication-views-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [
      { AttributeName: "publicationId", KeyType: "HASH" },
      { AttributeName: "viewerEmail", KeyType: "RANGE" }
    ],
    AttributeDefinitions: [
      { AttributeName: "publicationId", AttributeType: "S" },
      { AttributeName: "viewerEmail", AttributeType: "S" }
    ]
  },

  // RATINGS
  {
    TableName: `${project}-ratings-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [
      { AttributeName: "targetKey", KeyType: "HASH" },
      { AttributeName: "email", KeyType: "RANGE" }
    ],
    AttributeDefinitions: [
      { AttributeName: "targetKey", AttributeType: "S" },
      { AttributeName: "email", AttributeType: "S" }
    ]
  },

  // REPORTS
  {
    TableName: `${project}-reports-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [
      { AttributeName: "id", AttributeType: "S" },
      { AttributeName: "status", AttributeType: "S" },
      { AttributeName: "createdAt", AttributeType: "S" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "StatusIndex",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },

  // SANCTIONS
  {
    TableName: `${project}-sanctions-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [
      { AttributeName: "id", AttributeType: "S" },
      { AttributeName: "userEmail", AttributeType: "S" },
      { AttributeName: "status", AttributeType: "S" },
      { AttributeName: "createdAt", AttributeType: "S" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "StatusCreatedAtIndex",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "UserCreatedAtIndex",
        KeySchema: [
          { AttributeName: "userEmail", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },

  // CATEGORIES
  {
    TableName: `${project}-categories-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }]
  },

  // NOTIFICATIONS
  {
    TableName: `${project}-notifications-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [
      { AttributeName: "id", AttributeType: "S" },
      { AttributeName: "recipientEmail", AttributeType: "S" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "UserIndex",
        KeySchema: [{ AttributeName: "recipientEmail", KeyType: "HASH" }],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },

  // PRIVATE MESSAGES
  {
    TableName: `${project}-messages-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [
      { AttributeName: "threadKey", KeyType: "HASH" },
      { AttributeName: "messageKey", KeyType: "RANGE" }
    ],
    AttributeDefinitions: [
      { AttributeName: "threadKey", AttributeType: "S" },
      { AttributeName: "messageKey", AttributeType: "S" },
      { AttributeName: "id", AttributeType: "S" },
      { AttributeName: "recipientEmail", AttributeType: "S" },
      { AttributeName: "senderEmail", AttributeType: "S" },
      { AttributeName: "sentAt", AttributeType: "S" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "MessageIdIndex",
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "RecipientSentAtIndex",
        KeySchema: [
          { AttributeName: "recipientEmail", KeyType: "HASH" },
          { AttributeName: "sentAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "SenderSentAtIndex",
        KeySchema: [
          { AttributeName: "senderEmail", KeyType: "HASH" },
          { AttributeName: "sentAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },

  // APPEALS
  {
    TableName: `${project}-appeals-${env}`,
    BillingMode: "PAY_PER_REQUEST",
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [
      { AttributeName: "id", AttributeType: "S" },
      { AttributeName: "sanctionId", AttributeType: "S" },
      { AttributeName: "userEmail", AttributeType: "S" },
      { AttributeName: "status", AttributeType: "S" },
      { AttributeName: "createdAt", AttributeType: "S" }
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "StatusCreatedAtIndex",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "SanctionCreatedAtIndex",
        KeySchema: [
          { AttributeName: "sanctionId", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      },
      {
        IndexName: "UserCreatedAtIndex",
        KeySchema: [
          { AttributeName: "userEmail", KeyType: "HASH" },
          { AttributeName: "createdAt", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  }
];

// 🚀 Ejecutar todo
const seedTable = async (tableName, seedFileName) => {
  const seedPath = path.resolve(__dirname, "src", "seeds", seedFileName);
  if (!fs.existsSync(seedPath)) return;

  const items = JSON.parse(fs.readFileSync(seedPath, "utf8"));
  for (const item of items) {
    await docClient.send(new PutCommand({
      TableName: tableName,
      Item: item
    }));
  }

  console.log(`✅ Seed aplicado: ${tableName} (${items.length})`);
};

const seedLocalData = async () => {
  await seedTable(`${project}-users-${env}`, "users.json");
  await seedTable(`${project}-categories-${env}`, "categories.json");
};

const run = async () => {
  for (const table of tables) {
    await createTable(table);
  }

  for (const table of tables) {
    await waitForTable(table.TableName);
  }

  await seedLocalData();
};

run();
