const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { create } = require("../dist/handlers/reports");
const { hidePublication } = require("../dist/handlers/admin");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Reports and moderation", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.REPORTS_TABLE = "reports";
    process.env.NOTIFICATIONS_TABLE = "notifications";
  });

  test("create should report an active publication", async () => {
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
      Item: { id: "pub-1", status: "active" }
    });
    ddbMock.on(PutCommand).resolves({});

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "consumer@test.com" }
          }
        }
      },
      body: JSON.stringify({
        targetType: "publication",
        targetId: "pub-1",
        reason: "Contenido inapropiado"
      })
    };

    const result = await create(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.report.status).toBe("pending");
    expect(body.report.targetType).toBe("publication");
    expect(body.report.reporterEmail).toBe("consumer@test.com");
  });

  test("hidePublication should mark publication as hidden", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "admin@test.com" }
    }).resolves({
      Item: { email: "admin@test.com", role: "admin", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "publications",
      Key: { id: "pub-1" }
    }).resolves({
      Item: { id: "pub-1", creatorEmail: "creator@test.com", status: "active" }
    });
    ddbMock.on(UpdateCommand).resolves({
      Attributes: { id: "pub-1", status: "hidden" }
    });
    ddbMock.on(PutCommand).resolves({});

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "admin@test.com" }
          }
        }
      },
      body: JSON.stringify({ id: "pub-1" })
    };

    const result = await hidePublication(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.publication.status).toBe("hidden");

    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(updateCall.TableName).toBe("publications");
    expect(updateCall.ExpressionAttributeValues[":status"]).toBe("hidden");

    const notificationCall = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    expect(notificationCall.TableName).toBe(process.env.NOTIFICATIONS_TABLE);
    expect(notificationCall.Item.type).toBe("moderation_action");
  });
});
