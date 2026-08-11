const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { create } = require("../dist/handlers/ratings");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Ratings Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.RATINGS_TABLE = "ratings";
    process.env.NOTIFICATIONS_TABLE = "notifications";
  });

  test("create should rate publication and update rating summary", async () => {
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
      Item: { id: "pub-1", creatorEmail: "creator@test.com", status: "active", ratingAvg: 4, ratingCount: 2 }
    });
    ddbMock.on(GetCommand, {
      TableName: "ratings",
      Key: { targetKey: "publication#pub-1", email: "consumer@test.com" }
    }).resolves({});
    ddbMock.on(UpdateCommand).resolves({});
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
        rating: 5,
        comment: "Buen contenido"
      })
    };

    const result = await create(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.message).toBe("Calificacion creada");
    expect(body.summary.ratingCount).toBe(3);
    expect(body.summary.ratingAvg).toBe(4.33);

    const putCall = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    expect(putCall.TableName).toBe("ratings");
    expect(putCall.Item.targetKey).toBe("publication#pub-1");
    expect(putCall.Item.rating).toBe(5);

    const notificationCall = ddbMock.commandCalls(PutCommand)[1].args[0].input;
    expect(notificationCall.TableName).toBe("notifications");
    expect(notificationCall.Item.recipientEmail).toBe("creator@test.com");
    expect(notificationCall.Item.type).toBe("content_rated");

    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(updateCall.TableName).toBe("publications");
    expect(updateCall.ExpressionAttributeValues[":avg"]).toBe(4.33);
    expect(updateCall.ExpressionAttributeValues[":count"]).toBe(3);
  });
});
