const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { save } = require("../dist/handlers/savedPublications");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Saved Publications Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.SAVED_PUBLICATIONS_TABLE = "saved_publications";
  });

  test("save should create saved relation and increment counter", async () => {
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
      Item: { id: "pub-1", title: "Publicacion", status: "active" }
    });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({});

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

    const result = await save(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.message).toBe("Publicacion guardada");

    const putCall = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    expect(putCall.TableName).toBe("saved_publications");
    expect(putCall.Item.email).toBe("consumer@test.com");
    expect(putCall.Item.publicationId).toBe("pub-1");

    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(updateCall.TableName).toBe("publications");
    expect(updateCall.Key.id).toBe("pub-1");
    expect(updateCall.UpdateExpression).toContain("if_not_exists");
    expect(updateCall.ConditionExpression).toContain("attribute_exists(id)");
    expect(updateCall.ExpressionAttributeValues[":one"]).toBe(1);
  });
});
