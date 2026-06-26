const { DynamoDBDocumentClient, ScanCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { list } = require("../src/handlers/publications");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Publications Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
  });

  test("list should return items and nextToken", async () => {
    ddbMock.on(ScanCommand).resolves({
      Items: [{ id: "1", content: "Test" }],
      LastEvaluatedKey: { id: "1" }
    });

    const event = {
      queryStringParameters: { limit: "10" }
    };

    const result = await list(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.nextToken).toBeDefined();
  });
});
