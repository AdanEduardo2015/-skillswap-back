const { DynamoDBDocumentClient, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { requireCreator } = require("../utils/auth");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const fetchCreatorPublications = async (creatorEmail) => {
  const items = [];
  let ExclusiveStartKey;

  do {
    const result = await docClient.send(new QueryCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      IndexName: "CreatorCreatedAtIndex",
      KeyConditionExpression: "#creatorEmail = :creatorEmail",
      ExpressionAttributeNames: {
        "#creatorEmail": "creatorEmail"
      },
      ExpressionAttributeValues: {
        ":creatorEmail": String(creatorEmail)
      },
      ExclusiveStartKey,
      ScanIndexForward: false
    }));

    items.push(...(result.Items || []));
    ExclusiveStartKey = result.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  return items;
};

const sumField = (items, field) =>
  items.reduce((total, item) => total + Number(item[field] || 0), 0);

const topBy = (items, field, limit = 5) =>
  [...items]
    .sort((a, b) => Number(b[field] || 0) - Number(a[field] || 0))
    .slice(0, limit)
    .map((item) => ({
      id: item.id,
      title: item.title,
      categoryId: item.categoryId,
      createdAt: item.createdAt,
      [field]: Number(item[field] || 0)
    }));

module.exports.get = async (event) => {
  try {
    const auth = await requireCreator(docClient, event);
    if (!auth.ok) return auth.response;

    const publications = await fetchCreatorPublications(auth.email);
    const activePublications = publications.filter((item) => item.status !== "deleted");
    const ratingCount = sumField(activePublications, "ratingCount");
    const ratingTotal = activePublications.reduce((total, item) => {
      return total + Number(item.ratingAvg || 0) * Number(item.ratingCount || 0);
    }, 0);
    const ratingAvg = ratingCount > 0 ? Number((ratingTotal / ratingCount).toFixed(2)) : 0;

    const dashboard = {
      creator: {
        email: auth.email,
        username: auth.user.username,
        followersCount: Number(auth.user.followersCount || 0),
        ratingAvg: Number(auth.user.ratingAvg || 0),
        ratingCount: Number(auth.user.ratingCount || 0)
      },
      totals: {
        publications: activePublications.length,
        views: sumField(activePublications, "viewsCount"),
        likes: sumField(activePublications, "likesCount"),
        comments: sumField(activePublications, "commentsCount"),
        shares: sumField(activePublications, "sharesCount"),
        saved: sumField(activePublications, "savedCount"),
        ratingAvg,
        ratingCount
      },
      topPublications: {
        byViews: topBy(activePublications, "viewsCount"),
        byRating: topBy(
          activePublications.filter((item) => Number(item.ratingCount || 0) > 0),
          "ratingAvg"
        ),
        bySaved: topBy(activePublications, "savedCount")
      }
    };

    return responses.success({ dashboard });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
