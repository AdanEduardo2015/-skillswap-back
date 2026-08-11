const { DynamoDBDocumentClient, GetCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { get } = require("../dist/handlers/creatorDashboard");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Creator Dashboard Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.PUBLICATIONS_TABLE = "publications";
  });

  test("get should aggregate creator metrics", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "creator@test.com" }
    }).resolves({
      Item: {
        email: "creator@test.com",
        username: "Creator",
        role: "creator",
        isBanned: false,
        followersCount: 7,
        ratingAvg: 4.5,
        ratingCount: 2
      }
    });
    ddbMock.on(QueryCommand).resolves({
      Items: [
        {
          id: "pub-1",
          title: "Uno",
          creatorEmail: "creator@test.com",
          status: "active",
          viewsCount: 10,
          likesCount: 3,
          commentsCount: 2,
          sharesCount: 1,
          savedCount: 4,
          ratingAvg: 5,
          ratingCount: 2
        },
        {
          id: "pub-2",
          title: "Dos",
          creatorEmail: "creator@test.com",
          status: "active",
          viewsCount: 4,
          likesCount: 1,
          commentsCount: 1,
          sharesCount: 0,
          savedCount: 2,
          ratingAvg: 3,
          ratingCount: 1
        }
      ]
    });

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "creator@test.com" }
          }
        }
      }
    };

    const result = await get(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.dashboard.creator.followersCount).toBe(7);
    expect(body.dashboard.totals.publications).toBe(2);
    expect(body.dashboard.totals.views).toBe(14);
    expect(body.dashboard.totals.likes).toBe(4);
    expect(body.dashboard.totals.comments).toBe(3);
    expect(body.dashboard.totals.saved).toBe(6);
    expect(body.dashboard.totals.ratingAvg).toBe(4.33);
    expect(body.dashboard.topPublications.byViews[0].id).toBe("pub-1");

    const queryCall = ddbMock.commandCalls(QueryCommand).map(c => c.args[0].input).find(input => input.IndexName === "CreatorCreatedAtIndex");
    expect(queryCall).toBeDefined();
    expect(queryCall.IndexName).toBe("CreatorCreatedAtIndex");
  });
});
