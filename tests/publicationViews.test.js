const { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { recordView } = require("../dist/handlers/publications");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Publication Views Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.PUBLICATION_VIEWS_TABLE = "publication_views";
    process.env.SANCTIONS_TABLE = "sanctions";
    ddbMock.on(QueryCommand, {
      TableName: "sanctions"
    }).resolves({ Items: [] });
  });

  test("record should create unique viewer relation and increment views counter", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "publications",
      Key: { id: "pub-1" }
    }).resolves({
      Item: {
        id: "pub-1",
        creatorEmail: "creator@test.com",
        status: "active",
        videoUrl: "https://cdn.example.com/video.mp4",
        viewsCount: 7
      }
    });
    ddbMock.on(TransactWriteCommand).resolves({});

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "consumer@test.com" }
          }
        }
      },
      body: JSON.stringify({ publicationId: "pub-1" })
    };

    const result = await recordView(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.counted).toBe(true);
    expect(body.viewsCount).toBe(8);

    const transaction = ddbMock.commandCalls(TransactWriteCommand)[0].args[0].input;
    expect(transaction.TransactItems[0].Put.TableName).toBe("publication_views");
    expect(transaction.TransactItems[0].Put.Item).toMatchObject({
      publicationId: "pub-1",
      viewerEmail: "consumer@test.com",
      creatorEmail: "creator@test.com"
    });
    expect(transaction.TransactItems[1].Update.TableName).toBe("publications");
    expect(transaction.TransactItems[1].Update.UpdateExpression).toContain("if_not_exists");
  });

  test("record should not count creator watching their own video", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "creator@test.com" }
    }).resolves({
      Item: { email: "creator@test.com", role: "creator", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "publications",
      Key: { id: "pub-1" }
    }).resolves({
      Item: {
        id: "pub-1",
        creatorEmail: "creator@test.com",
        status: "active",
        videoUrl: "https://cdn.example.com/video.mp4",
        viewsCount: 3
      }
    });

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "creator@test.com" }
          }
        }
      },
      body: JSON.stringify({ publicationId: "pub-1" })
    };

    const result = await recordView(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.counted).toBe(false);
    expect(body.viewsCount).toBe(3);
    expect(ddbMock.commandCalls(TransactWriteCommand)).toHaveLength(0);
  });

  test("record should be idempotent for duplicate views", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "publications",
      Key: { id: "pub-1" }
    }).resolves({
      Item: {
        id: "pub-1",
        creatorEmail: "creator@test.com",
        status: "active",
        videoUrl: "https://cdn.example.com/video.mp4",
        viewsCount: 7
      }
    });
    ddbMock.on(TransactWriteCommand).rejects(Object.assign(new Error("duplicate"), {
      name: "TransactionCanceledException"
    }));

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "consumer@test.com" }
          }
        }
      },
      body: JSON.stringify({ publicationId: "pub-1" })
    };

    const result = await recordView(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.counted).toBe(false);
  });
});
