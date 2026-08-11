const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { create, list } = require("../dist/handlers/publications");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Publications Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.CATEGORIES_TABLE = "categories";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.LIKES_TABLE = "likes";
    process.env.SAVED_PUBLICATIONS_TABLE = "saved-publications";
  });

  test("list should return items and nextToken", async () => {
    ddbMock.on(QueryCommand).resolves({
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

    const queryCall = ddbMock.commandCalls(QueryCommand)[0].args[0].input;
    expect(queryCall.IndexName).toBe("StatusCreatedAtIndex");
    expect(queryCall.KeyConditionExpression).toBe("#status = :status");
  });

  test("list should expose publication author snapshot", async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [{
        id: "pub-author",
        title: "Con autor",
        authorEmail: "ana@example.com",
        authorUsername: "Ana creadora",
        authorProfilePicture: "https://cdn.example.com/ana.png"
      }]
    });

    const result = await list({ queryStringParameters: { limit: "10" } });
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.items[0].user).toMatchObject({
      email: "ana@example.com",
      username: "Ana creadora",
      profilePicture: "https://cdn.example.com/ana.png"
    });
  });

  test("list should support discovery filters and saved sort", async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [{ id: "1", title: "React para principiantes" }]
    });

    const event = {
      queryStringParameters: {
        q: "React",
        categoryId: "tecnologia",
        tag: "frontend",
        format: "video",
        sort: "mostSaved",
        limit: "5"
      }
    };

    const result = await list(event);
    const body = JSON.parse(result.body);
    const queryCall = ddbMock.commandCalls(QueryCommand)[0].args[0].input;

    expect(result.statusCode).toBe(200);
    expect(body.sort).toBe("mostSaved");
    expect(queryCall.IndexName).toBe("StatusSavedIndex");
    expect(queryCall.KeyConditionExpression).toBe("#status = :status");
    expect(queryCall.FilterExpression).toContain("#categoryId = :categoryId");
    expect(queryCall.FilterExpression).toContain("#format = :format");
    expect(queryCall.FilterExpression).toContain("contains(#tags, :tag0)");
    expect(queryCall.FilterExpression).toContain("contains(#searchText, :q)");
    expect(queryCall.ExpressionAttributeValues[":q"]).toBe("react");
  });

  test("create should require educational structure", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "creator@test.com" }
    }).resolves({
      Item: {
        email: "creator@test.com",
        username: "Creator Real",
        profilePicture: "https://cdn.example.com/creator.png",
        role: "creator",
        isBanned: false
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
      body: JSON.stringify({ content: "Contenido sin titulo ni categoria" })
    };

    const result = await create(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("title es requerido");
  });

  test("create should save structured educational publication", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "creator@test.com" }
    }).resolves({
      Item: {
        email: "creator@test.com",
        username: "Creator Real",
        profilePicture: "https://cdn.example.com/creator.png",
        role: "creator",
        isBanned: false
      }
    });
    ddbMock.on(GetCommand, {
      TableName: "categories",
      Key: { id: "tecnologia" }
    }).resolves({
      Item: { id: "tecnologia", name: "Tecnologia", isActive: true }
    });
    ddbMock.on(PutCommand).resolves({});

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "creator@test.com" }
          }
        }
      },
      body: JSON.stringify({
        title: "Introduccion a TypeScript",
        content: "Contenido educativo",
        categoryId: "tecnologia",
        format: "article",
        tags: ["typescript", "programacion"]
      })
    };

    const result = await create(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.publication.creatorEmail).toBe("creator@test.com");
    expect(body.publication.authorId).toBe("creator@test.com");
    expect(body.publication.authorUsername).toBe("Creator Real");
    expect(body.publication.authorProfilePicture).toBe("https://cdn.example.com/creator.png");
    expect(body.publication.user.username).toBe("Creator Real");
    expect(body.publication.user.profilePicture).toBe("https://cdn.example.com/creator.png");
    expect(body.publication.categoryId).toBe("tecnologia");
    expect(body.publication.format).toBe("article");
    expect(body.publication.status).toBe("active");
    expect(body.publication.searchText).toContain("introduccion a typescript");
    expect(body.publication.searchText).toContain("programacion");
    expect(body.publication.savedCount).toBe(0);
    expect(body.publication.viewsCount).toBe(0);
    expect(body.publication.ratingAvg).toBe(0);
  });

  test("create should promote consumer to creator when publishing", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "categories",
      Key: { id: "tecnologia" }
    }).resolves({
      Item: { id: "tecnologia", name: "Tecnologia", isActive: true }
    });
    ddbMock.on(UpdateCommand).resolves({
      Attributes: { email: "consumer@test.com", role: "creator", isBanned: false }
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
        title: "Primer video",
        content: "Contenido educativo",
        categoryId: "tecnologia",
        format: "video",
        videoUrl: "https://cdn.example.com/video.mp4"
      })
    };

    const result = await create(event);
    const body = JSON.parse(result.body);
    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;

    expect(result.statusCode).toBe(201);
    expect(updateCall.TableName).toBe("users");
    expect(updateCall.Key.email).toBe("consumer@test.com");
    expect(updateCall.ExpressionAttributeValues[":role"]).toBe("creator");
    expect(body.user.role).toBe("creator");
    expect(body.publication.creatorEmail).toBe("consumer@test.com");
  });

  test("create should reject images and location payloads", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "creator@test.com" }
    }).resolves({
      Item: { email: "creator@test.com", role: "creator", isBanned: false }
    });

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "creator@test.com" }
          }
        }
      },
      body: JSON.stringify({
        title: "Contenido con imagen",
        content: "Contenido educativo",
        categoryId: "tecnologia",
        format: "image",
        imageUrl: "https://example.com/image.png",
        lat: 19.4326,
        long: -99.1332
      })
    };

    const result = await create(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("Las publicaciones no permiten imagenes");
  });
});
