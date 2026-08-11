const { DynamoDBDocumentClient, GetCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { canManageResource, getRequesterEmail, getUserByEmail } = require("../utils/auth");
const {
  getPublicationOwnerEmail,
  loadPublicationAuthors,
  withPublicationAuthor,
} = require("../utils/publicationAuthors");
const {
  buildPublicationQuery,
  decodeToken,
  encodeToken,
  parseLimit,
  parseTags
} = require("../utils/publicationDiscovery");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const getOwnerEmail = getPublicationOwnerEmail;

const enrichPublications = async (items, currentUserEmail) => {
  if (!items || items.length === 0) return [];
  const currentUser = currentUserEmail ? await getUserByEmail(docClient, currentUserEmail) : null;
  const authorByEmail = await loadPublicationAuthors(docClient, items);

  return await Promise.all(items.map(async (item) => {
    let isLiked = false;
    let isSaved = false;

    if (currentUserEmail) {
      const likeRes = await docClient.send(new GetCommand({
        TableName: process.env.LIKES_TABLE,
        Key: {
          targetId: String(item.id),
          email: String(currentUserEmail)
        }
      }));
      isLiked = Boolean(likeRes.Item);

      const savedRes = await docClient.send(new GetCommand({
        TableName: process.env.SAVED_PUBLICATIONS_TABLE,
        Key: {
          email: String(currentUserEmail),
          publicationId: String(item.id)
        }
      }));
      isSaved = Boolean(savedRes.Item);
    }

    const ownerEmail = getOwnerEmail(item);

    return {
      ...withPublicationAuthor(item, authorByEmail),
      isLiked,
      isSaved,
      canUpdate: canManageResource(currentUser, ownerEmail),
      canDelete: canManageResource(currentUser, ownerEmail)
    };
  }));
};

const buildAppliedFilters = (params, sort) => ({
  q: params.q || null,
  categoryId: params.categoryId || null,
  tags: parseTags(params.tags || params.tag),
  format: params.format || null,
  creatorEmail: params.creatorEmail || params.email || null,
  sort
});

module.exports.list = async (event) => {
  try {
    const params = event.queryStringParameters || {};
    const limit = parseLimit(params.limit);
    const nextToken = params.nextToken;
    const currentUserEmail = getRequesterEmail(event);
    const query = buildPublicationQuery(params);
    const { sort, ...queryInput } = query;

    const command = new QueryCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
      ...queryInput
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);
    const enrichedItems = await enrichPublications(Items, currentUserEmail);

    return responses.success({
      items: enrichedItems,
      filters: buildAppliedFilters(params, sort),
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
