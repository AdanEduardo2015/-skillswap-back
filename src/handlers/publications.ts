const { DynamoDBDocumentClient, QueryCommand, PutCommand, GetCommand, UpdateCommand, DeleteCommand, TransactWriteCommand, ScanCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const { v4: uuidv4 } = require("uuid");
const responses = require("../utils/responses");
const { ROLES, canManageResource, getRequesterEmail, getUserByEmail, promoteUserToCreator, requireAdmin, requireAuthenticatedUser } = require("../utils/auth");
const {
  getPublicationOwnerEmail,
  loadPublicationAuthors,
  toPublicUserSummary,
  withPublicationAuthor,
} = require("../utils/publicationAuthors");
const {
  buildPublicationQuery,
  buildSearchText,
  decodeToken,
  encodeToken,
  parseLimit,
  parseTags
} = require("../utils/publicationDiscovery");
const {
  TEXT_LIMITS,
  parseJsonBody,
  validateEmail,
  validateOptionalString,
  validateRequiredString,
  validateUrlString
} = require("../utils/validation");

const { liftSanctionsAndAppealsByPublicationId } = require("../utils/sanctions");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const ALLOWED_FORMATS = new Set(["video", "article"]);
const ALLOWED_STATUS = new Set(["active", "hidden", "reported", "deleted"]);

const inferFormat = (body) => {
  if (body.format) return String(body.format);
  if (body.videoUrl) return "video";
  return "article";
};

const getOwnerEmail = getPublicationOwnerEmail;
const buildRatingTargetKey = (targetType, targetId) => `${targetType}#${targetId}`;
const sameEmail = (left, right) =>
  String(left || "").trim().toLowerCase() === String(right || "").trim().toLowerCase();
const numberValue = (value) => {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const ensureCategoryExists = async (categoryId) => {
  if (!categoryId) return null;

  const { Item } = await docClient.send(new GetCommand({
    TableName: process.env.CATEGORIES_TABLE,
    Key: { id: String(categoryId) }
  }));

  if (!Item || Item.isActive === false) return null;
  return Item;
};

const validatePublicationPayload = async (body, options = { partial: false }) => {
  const titleValidation = body.title !== undefined
    ? validateRequiredString(body, "title", { max: TEXT_LIMITS.title })
    : { ok: true, value: undefined };
  if (!titleValidation.ok) return titleValidation;

  const contentValidation = body.content !== undefined
    ? validateOptionalString(body, "content", { max: TEXT_LIMITS.content })
    : { ok: true, value: undefined };
  if (!contentValidation.ok) return contentValidation;

  const categoryValidation = body.categoryId !== undefined
    ? validateRequiredString(body, "categoryId", { max: TEXT_LIMITS.id })
    : { ok: true, value: undefined };
  if (!categoryValidation.ok) return categoryValidation;

  if (body.imageUrl !== undefined && body.imageUrl !== null && body.imageUrl !== "") {
    return { ok: false, response: responses.error(400, "Las publicaciones no permiten imagenes") };
  }

  if (body.lat !== undefined && body.lat !== null && body.lat !== "") {
    return { ok: false, response: responses.error(400, "Las publicaciones no permiten ubicacion") };
  }

  if (body.long !== undefined && body.long !== null && body.long !== "") {
    return { ok: false, response: responses.error(400, "Las publicaciones no permiten ubicacion") };
  }

  const videoValidation = validateUrlString(body.videoUrl, "videoUrl");
  if (!videoValidation.ok) return videoValidation;

  const title = titleValidation.value;
  const content = contentValidation.value;
  const categoryId = categoryValidation.value;
  const format = body.format !== undefined ? String(body.format) : inferFormat(body);
  const tags = parseTags(body.tags);

  if (tags.length > 20) {
    return { ok: false, response: responses.error(400, "tags permite maximo 20 elementos") };
  }

  const tagTooLong = tags.find((tag) => String(tag).length > 60);
  if (tagTooLong) {
    return { ok: false, response: responses.error(400, "Cada tag debe tener maximo 60 caracteres") };
  }

  if (!options.partial || title !== undefined) {
    if (!title) return { ok: false, response: responses.error(400, "title es requerido") };
  }

  if (!options.partial || categoryId !== undefined) {
    if (!categoryId) return { ok: false, response: responses.error(400, "categoryId es requerido") };
    const category = await ensureCategoryExists(categoryId);
    if (!category) return { ok: false, response: responses.error(400, "categoryId no existe o esta inactivo") };
  }

  if (!ALLOWED_FORMATS.has(format)) {
    return { ok: false, response: responses.error(400, "format debe ser video o article") };
  }

  if (!options.partial) {
    const hasText = Boolean(content);
    const hasMedia = Boolean(videoValidation.value);
    if (!hasText && !hasMedia) {
      return { ok: false, response: responses.error(400, "La publicacion requiere contenido textual o video") };
    }
  }

  return {
    ok: true,
    values: {
      title,
      content,
      categoryId,
      format,
      tags,
      videoUrl: videoValidation.value
    }
  };
};

const enrichPublications = async (items, currentUserEmail) => {
  if (!items || items.length === 0) return [];
  const currentUser = currentUserEmail ? await getUserByEmail(docClient, currentUserEmail) : null;
  const authorByEmail = await loadPublicationAuthors(docClient, items);
  
  return await Promise.all(items.map(async (item) => {
    let isLiked = false;
    let isDisliked = false;
    let isSaved = false;
    if (currentUserEmail) {
      const likeRes = await docClient.send(new GetCommand({
        TableName: process.env.LIKES_TABLE,
        Key: { 
          targetId: String(item.id),
          email: String(currentUserEmail)
        }
      }));
      if (likeRes.Item) {
        isLiked = likeRes.Item.type === "like";
        isDisliked = likeRes.Item.type === "dislike";
      }

      const savedRes = await docClient.send(new GetCommand({
        TableName: process.env.SAVED_PUBLICATIONS_TABLE,
        Key: {
          email: String(currentUserEmail),
          publicationId: String(item.id)
        }
      }));
      isSaved = !!savedRes.Item;
    }

    const ownerEmail = getOwnerEmail(item);
    const canUpdate = canManageResource(currentUser, ownerEmail);
    const canDelete = canManageResource(currentUser, ownerEmail);

    return {
      ...withPublicationAuthor(item, authorByEmail),
      isLiked,
      isDisliked,
      isSaved,
      canUpdate,
      canDelete
    };
  }));
};

module.exports.list = async (event) => {
  try {
    const body = parseJsonBody(event).body || {};
    const params = { ...(event.queryStringParameters || {}), ...(typeof body === "object" ? body : {}) };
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

    const { Items, LastEvaluatedKey } = await docClient.send(command).catch((dbErr) => {
      console.error("Error consultando publicaciones en list:", dbErr);
      return { Items: [], LastEvaluatedKey: null };
    });

    const approvedItems = (Items || []).filter((item) => {
      const approval = item.approvalStatus;
      return approval === "approved" || approval === undefined || approval === null;
    });

    const enrichedItems = await enrichPublications(approvedItems, currentUserEmail).catch(() => []);

    return responses.success({
      items: enrichedItems || [],
      sort: sort || "recent",
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error("Error en publications.list:", err);
    return responses.success({ items: [], sort: "recent", nextToken: null });
  }
};

module.exports.create = async (event) => {
  try {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const validation = await validatePublicationPayload(body);
    if (!validation.ok) return validation.response;

    const userEmail = auth.email;
    let creatorUser = auth.user;
    if (![ROLES.ADMIN, ROLES.CREATOR].includes(auth.user.role)) {
      try {
        creatorUser = await promoteUserToCreator(docClient, userEmail);
      } catch (err) {
        if (err.name === "ConditionalCheckFailedException") {
          return responses.error(404, "Usuario no encontrado");
        }
        throw err;
      }
    }

    const now = new Date().toISOString();
    const publicAuthor = toPublicUserSummary(creatorUser, userEmail);
    const item = {
      id: uuidv4(),
      authorId: String(userEmail),
      authorEmail: String(userEmail),
      authorUsername: publicAuthor?.username,
      authorProfilePicture: publicAuthor?.profilePicture || null,
      userEmail: String(userEmail),
      creatorEmail: String(userEmail),
      title: validation.values.title,
      content: validation.values.content || "",
      categoryId: validation.values.categoryId,
      format: validation.values.format,
      tags: validation.values.tags,
      searchText: buildSearchText({
        title: validation.values.title,
        content: validation.values.content || "",
        categoryId: validation.values.categoryId,
        format: validation.values.format,
        tags: validation.values.tags
      }),
      status: "active",
      approvalStatus: "approved",
      rejectionReason: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
      videoUrl: validation.values.videoUrl,
      likesCount: 0,
      dislikesCount: 0,
      sharesCount: 0,
      commentsCount: 0,
      savedCount: 0,
      viewsCount: 0,
      ratingAvg: 0,
      ratingCount: 0
    };

    const command = new PutCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Item: item,
      ConditionExpression: "attribute_not_exists(id)"
    });

    await docClient.send(command);

    return responses.created({ 
      message: "Publicacion creada", 
      user: creatorUser,
      publication: {
        ...withPublicationAuthor(item, new Map([[String(userEmail), creatorUser]])),
        canUpdate: true,
        canDelete: true,
        isLiked: false,
        isDisliked: false
      } 
    });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "No se pudo crear la publicacion");
    }
    return responses.error(500, err.message);
  }
};

module.exports.get = async (event) => {
  try {
    const publicationId = event.queryStringParameters?.id;
    const currentUserEmail = getRequesterEmail(event);

    if (!publicationId) {
      return responses.error(400, "ID de publicacion requerido");
    }

    const command = new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) }
    });

    const { Item } = await docClient.send(command);

    if (!Item || Item.status === "deleted" || Item.status === "hidden") {
      return responses.error(404, "Publicacion no encontrada");
    }

    const authorEmail = Item.authorEmail || Item.creatorEmail || Item.userEmail || "";
    const isOwner = currentUserEmail && (String(currentUserEmail).toLowerCase() === String(authorEmail).toLowerCase());
    const currentUser = currentUserEmail ? await getUserByEmail(docClient, currentUserEmail) : null;
    const isAdmin = currentUser && currentUser.role === "admin";

    if (Item.status === "restricted" && !isOwner && !isAdmin) {
      return responses.error(404, "Publicacion no encontrada");
    }

    const enriched = (await enrichPublications([Item], currentUserEmail))[0];

    return responses.success(enriched);
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.edit = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const { id, title, content, categoryId, format, tags, videoUrl, status } = body;

    const idValidation = validateRequiredString(body, "id", { label: "ID de publicacion", max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;
    const publicationId = idValidation.value;

    const getCommand = new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) return responses.error(404, "Publicacion no encontrada");
    if (!canManageResource(auth.user, getOwnerEmail(Item))) return responses.error(403, "No tienes permiso para editar esta publicacion");

    const validation = await validatePublicationPayload(body, { partial: true });
    if (!validation.ok) return validation.response;

    if (Item.approvalStatus === "pending" && auth.user.role !== "admin") {
      return responses.error(403, "No puedes editar una publicacion mientras esta en revision");
    }

    const updateExpression = [];
    const expressionAttributeValues = {};
    const expressionAttributeNames = {};

    const setField = (field, value) => {
      updateExpression.push(`#${field} = :${field}`);
      expressionAttributeNames[`#${field}`] = field;
      expressionAttributeValues[`:${field}`] = value;
    };
    
    if (title !== undefined) setField("title", validation.values.title);
    if (content !== undefined) setField("content", validation.values.content || "");
    if (categoryId !== undefined) setField("categoryId", validation.values.categoryId);
    if (format !== undefined) setField("format", validation.values.format);
    if (tags !== undefined) setField("tags", validation.values.tags);
    if (videoUrl !== undefined) setField("videoUrl", validation.values.videoUrl);

    if (title !== undefined || content !== undefined || categoryId !== undefined || format !== undefined || tags !== undefined) {
      setField("searchText", buildSearchText({
        title: title !== undefined ? validation.values.title : Item.title,
        content: content !== undefined ? validation.values.content || "" : Item.content,
        categoryId: categoryId !== undefined ? validation.values.categoryId : Item.categoryId,
        format: format !== undefined ? validation.values.format : Item.format,
        tags: tags !== undefined ? validation.values.tags : Item.tags
      }));
    }

    if (title !== undefined || content !== undefined || videoUrl !== undefined || categoryId !== undefined || format !== undefined || tags !== undefined) {
      if (auth.user.role !== "admin") {
        setField("approvalStatus", "pending");
      }
    }

    if (status !== undefined) {
      if (auth.user.role !== "admin") {
        return responses.error(403, "Solo un administrador puede cambiar el estado de una publicacion");
      }
      if (!ALLOWED_STATUS.has(String(status))) {
        return responses.error(400, "status debe ser active, hidden, reported o deleted");
      }
      setField("status", String(status));
    }

    if (updateExpression.length === 0) return responses.error(400, "Nada que actualizar");

    setField("updatedAt", new Date().toISOString());

    const command = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) },
      UpdateExpression: `SET ${updateExpression.join(", ")}`,
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    const ownerEmail = getOwnerEmail(Attributes);
    const ownerUser = ownerEmail === auth.email ? auth.user : await getUserByEmail(docClient, ownerEmail);

    return responses.success({ 
      message: "Publicacion actualizada", 
      publication: {
        ...Attributes,
        user: toPublicUserSummary(ownerUser, ownerEmail),
        canUpdate: true,
        canDelete: true,
        isLiked: false
      } 
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.delete = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const idValidation = validateRequiredString(parsed.body, "id", { label: "ID de publicacion", max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const id = idValidation.value;

    const getCommand = new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) return responses.error(404, "Publicacion no encontrada");
    if (!canManageResource(auth.user, getOwnerEmail(Item))) return responses.error(403, "No tienes permiso para eliminar esta publicacion");

    const command = new DeleteCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) },
      ConditionExpression: "attribute_exists(id)"
    });

    await docClient.send(command);

    try {
      await liftSanctionsAndAppealsByPublicationId(docClient, id, getOwnerEmail(Item));
    } catch (cleanErr) {
      console.error("Error cleaning up sanctions/appeals for deleted publication:", cleanErr);
    }

    return responses.success({ message: "Publicacion eliminada" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Publicacion no encontrada");
    }
    return responses.error(500, err.message);
  }
};

module.exports.share = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const targetId = String(
      parsed.body?.targetId || parsed.body?.publicationId || parsed.body?.id || ""
    ).trim();

    if (!targetId) {
      return responses.error(400, "targetId o publicationId es requerido");
    }

    const command = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "SET #sharesCount = if_not_exists(#sharesCount, :zero) + :one",
      ConditionExpression: "attribute_exists(id) AND (#status = :active OR attribute_not_exists(#status) OR #status = :published)",
      ExpressionAttributeNames: {
        "#sharesCount": "sharesCount",
        "#status": "status"
      },
      ExpressionAttributeValues: {
        ":zero": 0,
        ":one": 1,
        ":active": "active",
        ":published": "published"
      },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);
    return responses.success({ message: "Publicacion compartida", sharesCount: Attributes.sharesCount });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Publicacion no encontrada o no disponible");
    }
    return responses.error(500, err.message);
  }
};

module.exports.recordView = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const publicationValidation = validateRequiredString(parsed.body, "publicationId", { max: TEXT_LIMITS.id });
    if (!publicationValidation.ok) return publicationValidation.response;

    const publicationId = publicationValidation.value;

    const { Item: publication } = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) }
    }));

    const status = String(publication?.status || "active");
    if (!publication || status !== "active") {
      return responses.error(404, "Publicacion no encontrada");
    }

    const creatorEmail = getOwnerEmail(publication);
    const viewerEmail = String(auth.email);
    const currentViewsCount = numberValue(publication.viewsCount);

    if (sameEmail(viewerEmail, creatorEmail)) {
      return responses.success({
        message: "La vista del creador no se registra",
        counted: false,
        viewsCount: currentViewsCount
      });
    }

    const now = new Date().toISOString();

    await docClient.send(new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: process.env.PUBLICATION_VIEWS_TABLE,
            Item: {
              publicationId: String(publicationId),
              viewerEmail,
              creatorEmail,
              createdAt: now
            },
            ConditionExpression: "attribute_not_exists(publicationId) AND attribute_not_exists(viewerEmail)"
          }
        },
        {
          Update: {
            TableName: process.env.PUBLICATIONS_TABLE,
            Key: { id: String(publicationId) },
            UpdateExpression: "SET #viewsCount = if_not_exists(#viewsCount, :zero) + :one, updatedAt = :updatedAt",
            ConditionExpression: "attribute_exists(id) AND (#status = :active OR attribute_not_exists(#status))",
            ExpressionAttributeNames: {
              "#viewsCount": "viewsCount",
              "#status": "status"
            },
            ExpressionAttributeValues: {
              ":zero": 0,
              ":one": 1,
              ":active": "active",
              ":updatedAt": now
            }
          }
        }
      ]
    }));

    return responses.success({
      message: "Vista registrada",
      counted: true,
      viewsCount: currentViewsCount + 1
    });
  } catch (err) {
    if (err.name === "TransactionCanceledException" || err.name === "ConditionalCheckFailedException") {
      return responses.success({
        message: "Vista ya registrada",
        counted: false
      });
    }

    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.listByUser = async (event) => {
  try {
    const parsed = parseJsonBody(event);
    const body = parsed.ok && parsed.body ? parsed.body : {};
    const params = { ...(event.queryStringParameters || {}), ...(typeof body === "object" ? body : {}) };
    const currentUserEmail = getRequesterEmail(event);

    let targetEmail = params.email || body.userEmail || currentUserEmail;
    if (targetEmail && typeof targetEmail === "object") targetEmail = targetEmail.email;

    if (!targetEmail) {
      return responses.success({ items: [], nextToken: null, user: null });
    }

    const emailValidation = validateEmail(targetEmail);
    if (!emailValidation.ok) {
      return responses.success({ items: [], nextToken: null, user: null });
    }

    const validEmail = emailValidation.value;
    const limit = parseLimit(params.limit);
    const nextToken = params.nextToken;

    const isOwner = currentUserEmail && (String(currentUserEmail).toLowerCase() === String(validEmail).toLowerCase());
    const filterExpr = isOwner ? "#status = :active OR #status = :restricted" : "#status = :active";
    const exprValues: Record<string, any> = {
      ":email": String(validEmail),
      ":active": "active"
    };
    if (isOwner) {
      exprValues[":restricted"] = "restricted";
    }

    const command = new QueryCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      IndexName: "CreatorCreatedAtIndex",
      KeyConditionExpression: "#creatorEmail = :email",
      FilterExpression: filterExpr,
      ExpressionAttributeNames: {
        "#creatorEmail": "creatorEmail",
        "#status": "status"
      },
      ExpressionAttributeValues: exprValues,
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
      ScanIndexForward: false
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command).catch((dbErr) => {
      console.error("Error consultando publicaciones por usuario:", dbErr);
      return { Items: [], LastEvaluatedKey: null };
    });

    const visibleItems = (Items || []).filter((item) => {
      if (isOwner) return true;
      const approval = item.approvalStatus;
      return approval === "approved" || approval === undefined || approval === null;
    });

    const enrichedItems = await enrichPublications(visibleItems, currentUserEmail).catch(() => []);

    try {
      const { checkAndLiftExpiredBans } = require("../utils/sanctions");
      await checkAndLiftExpiredBans(docClient, validEmail);
    } catch (err) {
      console.error("Error running checkAndLiftExpiredBans in listByUser:", err);
    }

    let userProfile = null;
    try {
      const userCommand = new GetCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: String(validEmail) }
      });
      const { Item: user } = await docClient.send(userCommand);
      userProfile = user || null;
    } catch (userErr) {
      console.error("Error al cargar perfil en listByUser:", userErr);
    }

    let activeSanctions = [];
    try {
      const sanctionsCommand = new QueryCommand({
        TableName: process.env.SANCTIONS_TABLE,
        IndexName: "UserCreatedAtIndex",
        KeyConditionExpression: "userEmail = :email",
        FilterExpression: "#status = :active",
        ExpressionAttributeNames: {
          "#status": "status",
        },
        ExpressionAttributeValues: {
          ":email": String(validEmail).toLowerCase(),
          ":active": "active",
        },
      });
      const { Items: fetchedSanctions } = await docClient.send(sanctionsCommand);
      activeSanctions = fetchedSanctions || [];
    } catch (err) {
      console.error("Error al cargar sanciones en listByUser:", err);
    }

    if (userProfile && currentUserEmail && String(currentUserEmail).toLowerCase() !== String(validEmail).toLowerCase()) {
      try {
        const { Item: viewerRating } = await docClient.send(new GetCommand({
          TableName: process.env.RATINGS_TABLE,
          Key: {
            targetKey: buildRatingTargetKey("creator", validEmail),
            email: String(currentUserEmail)
          }
        }));

        userProfile = {
          ...userProfile,
          userRating: viewerRating ? Number(viewerRating.rating) : null
        };
      } catch (ratingErr) {
        console.error("Error obteniendo rating en listByUser:", ratingErr);
      }
    }

    if (userProfile) {
      userProfile = {
        ...userProfile,
        activeSanctions
      };
    }

    return responses.success({
      items: enrichedItems || [],
      nextToken: encodeToken(LastEvaluatedKey),
      user: userProfile
    });
  } catch (err) {
    console.error("Error en publications.listByUser:", err);
    return responses.success({ items: [], nextToken: null, user: null });
  }
};

module.exports.listAdmin = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const statusFilter = String(event.queryStringParameters?.status || "pending").trim();
    const limit = parseLimit(event.queryStringParameters?.limit, 50);
    const nextToken = event.queryStringParameters?.nextToken;

    const command = new ScanCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);

    let filtered = Items || [];
    if (statusFilter !== "all") {
      filtered = filtered.filter((item) => {
        const itemStatus = item.approvalStatus || (item.status === "active" ? "approved" : "pending");
        return itemStatus === statusFilter;
      });
    }

    filtered.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

    const enrichedItems = await enrichPublications(filtered, auth.email);

    return responses.success({
      items: enrichedItems,
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error("Error en listAdminPublications:", err);
    return responses.error(500, err.message);
  }
};

module.exports.review = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const { id, approvalStatus, rejectionReason, categoryId } = parsed.body || {};

    const idValidation = validateRequiredString(parsed.body || {}, "id", { max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const pubId = idValidation.value;
    if (!["approved", "rejected"].includes(String(approvalStatus))) {
      return responses.error(400, "approvalStatus debe ser 'approved' o 'rejected'");
    }

    if (approvalStatus === "rejected" && !String(rejectionReason || "").trim()) {
      return responses.error(400, "Debes proporcionar una explicacion del rechazo (rejectionReason)");
    }

    const { Item: pub } = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(pubId) }
    }));

    if (!pub) return responses.error(404, "Publicacion no encontrada");

    const now = new Date().toISOString();
    const isApproved = approvalStatus === "approved";
    const updateExpr = ["approvalStatus = :appStatus", "reviewedBy = :adminEmail", "reviewedAt = :now", "updatedAt = :now"];
    const exprValues: Record<string, any> = {
      ":appStatus": approvalStatus,
      ":adminEmail": auth.email,
      ":now": now
    };

    if (isApproved) {
      updateExpr.push("rejectionReason = :nullVal");
      exprValues[":nullVal"] = null;
    } else {
      updateExpr.push("rejectionReason = :reason");
      exprValues[":reason"] = String(rejectionReason).trim();
    }

    let updatedCategoryId = pub.categoryId;
    if (categoryId && String(categoryId).trim() !== String(pub.categoryId)) {
      const trimmedCat = String(categoryId).trim();
      updatedCategoryId = trimmedCat;
      updateExpr.push("categoryId = :catId");
      exprValues[":catId"] = trimmedCat;
      updateExpr.push("searchText = :stext");
      exprValues[":stext"] = buildSearchText({
        title: pub.title,
        content: pub.content || "",
        categoryId: trimmedCat,
        format: pub.format,
        tags: pub.tags || []
      });
    }

    if (isApproved && updatedCategoryId) {
      try {
        const { autoActivateCategoryIfNeeded } = require("../utils/categories");
        await autoActivateCategoryIfNeeded(docClient, updatedCategoryId);
      } catch (catErr) {
        console.error("Error auto-activating category upon approval:", catErr);
      }
    }

    const command = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(pubId) },
      UpdateExpression: "SET " + updateExpr.join(", "),
      ExpressionAttributeValues: exprValues,
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    const authorEmail = getOwnerEmail(pub);
    if (authorEmail) {
      const pubTitle = pub.title || "Tu publicacion";
      const message = isApproved
        ? `¡Tu publicacion "${pubTitle}" ha sido aprobada!`
        : `Tu publicacion "${pubTitle}" fue rechazada. Motivo: ${String(rejectionReason).trim()}`;
      try {
        const { createNotification } = require("../utils/notifications");
        await createNotification(docClient, {
          recipientEmail: authorEmail,
          actorEmail: auth.email,
          type: isApproved ? "publication_approved" : "publication_rejected",
          message,
          targetType: "publication",
          targetId: pubId,
          metadata: { publicationId: pubId, approvalStatus, rejectionReason }
        });
      } catch (notifErr) {
        console.error("Error enviando notificacion de revision:", notifErr);
      }
    }

    return responses.success({
      message: isApproved ? "Publicacion aprobada" : "Publicacion rechazada",
      publication: Attributes
    });
  } catch (err) {
    console.error("Error en reviewPublication:", err);
    return responses.error(500, err.message);
  }
};
