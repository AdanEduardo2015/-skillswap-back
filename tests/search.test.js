const { DynamoDBDocumentClient, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { list } = require("../dist/handlers/search");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Search Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.LIKES_TABLE = "likes";
    process.env.SAVED_PUBLICATIONS_TABLE = "saved-publications";
  });

  test("search should combine text, category, tags, format, creator and popularity sort", async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [{ id: "1", title: "TypeScript avanzado", creatorEmail: "creator@test.com" }],
      LastEvaluatedKey: { id: "1", status: "active" }
    });

    const event = {
      queryStringParameters: {
        q: "TypeScript",
        categoryId: "tecnologia",
        tags: "backend,aws",
        format: "article",
        creatorEmail: "creator@test.com",
        sort: "mostViewed",
        limit: "10"
      }
    };

    const result = await list(event);
    const body = JSON.parse(result.body);
    const queryCall = ddbMock.commandCalls(QueryCommand)[0].args[0].input;

    expect(result.statusCode).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.filters.sort).toBe("mostViewed");
    expect(body.filters.tags).toEqual(["backend", "aws"]);
    expect(body.nextToken).toBeDefined();
    expect(queryCall.IndexName).toBe("StatusViewsIndex");
    expect(queryCall.KeyConditionExpression).toBe("#status = :status");
    expect(queryCall.FilterExpression).toContain("#categoryId = :categoryId");
    expect(queryCall.FilterExpression).toContain("#creatorEmail = :creatorEmail");
    expect(queryCall.FilterExpression).toContain("#format = :format");
    expect(queryCall.FilterExpression).toContain("contains(#tags, :tag0)");
    expect(queryCall.FilterExpression).toContain("contains(#tags, :tag1)");
    expect(queryCall.FilterExpression).toContain("contains(#searchText, :q)");
    expect(queryCall.ExpressionAttributeValues[":q"]).toBe("typescript");
    expect(queryCall.ExpressionAttributeValues[":tag0"]).toBe("backend");
    expect(queryCall.ScanIndexForward).toBe(false);
  });

  test("search should allow discovery without text using recent publications", async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [{ id: "1", title: "Contenido reciente" }]
    });

    const result = await list({ queryStringParameters: { limit: "5" } });
    const body = JSON.parse(result.body);
    const queryCall = ddbMock.commandCalls(QueryCommand)[0].args[0].input;

    expect(result.statusCode).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.filters.sort).toBe("recent");
    expect(queryCall.IndexName).toBe("StatusCreatedAtIndex");
    expect(queryCall.FilterExpression).toBeUndefined();
  });
});
