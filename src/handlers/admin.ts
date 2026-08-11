const { DynamoDBDocumentClient, GetCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { requireAdmin, ROLES } = require("../utils/auth");
const { createNotification } = require("../utils/notifications");
const {
  SANCTION_TYPES,
  allowedSanctionTypes,
  createSanctionAndApply,
  liftActiveBanSanctionsForUser,
} = require("../utils/sanctions");
const {
  TEXT_LIMITS,
  parseJsonBody,
  validateEmail,
  validateOptionalString,
  validateRequiredString,
  validateStringArray,
  validateUrlString
} = require("../utils/validation");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

module.exports.makeModerator = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const emailValidation = validateEmail(parsed.body.email);
    if (!emailValidation.ok) return emailValidation.response;

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: emailValidation.value },
      UpdateExpression: "SET #role = :role, updatedAt = :updatedAt",
      ExpressionAttributeNames: { "#role": "role" },
      ExpressionAttributeValues: {
        ":role": ROLES.CREATOR,
        ":updatedAt": new Date().toISOString()
      },
      ConditionExpression: "attribute_exists(email)",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Usuario ascendido a creador", user: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Usuario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.removeModerator = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const emailValidation = validateEmail(parsed.body.email);
    if (!emailValidation.ok) return emailValidation.response;

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: emailValidation.value },
      UpdateExpression: "SET #role = :role, updatedAt = :updatedAt",
      ExpressionAttributeNames: { "#role": "role" },
      ExpressionAttributeValues: {
        ":role": ROLES.CONSUMER,
        ":updatedAt": new Date().toISOString()
      },
      ConditionExpression: "attribute_exists(email)",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Permisos de creador revocados", user: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Usuario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.banUser = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const emailValidation = validateEmail(parsed.body.email);
    if (!emailValidation.ok) return emailValidation.response;

    const descriptionValidation = validateOptionalString(parsed.body, "description", {
      max: TEXT_LIMITS.sanctionDescription,
    });
    if (!descriptionValidation.ok) return descriptionValidation.response;

    const endsAtValidation = validateOptionalString(parsed.body, "endsAt", { max: TEXT_LIMITS.id, nullable: true });
    if (!endsAtValidation.ok) return endsAtValidation.response;

    const reportIdValidation = validateOptionalString(parsed.body, "reportId", { max: TEXT_LIMITS.id, nullable: true });
    if (!reportIdValidation.ok) return reportIdValidation.response;

    const sanctionType = String(parsed.body.type || SANCTION_TYPES.PERMANENT_BAN);
    if (!allowedSanctionTypes.has(sanctionType)) {
      return responses.error(400, "type debe ser warning, temporary_ban, permanent_ban o content_restriction");
    }

    const result = await createSanctionAndApply(docClient, {
      userEmail: emailValidation.value,
      type: sanctionType,
      description: descriptionValidation.value || "Cuenta restringida por administracion",
      endsAt: endsAtValidation.value,
      createdBy: auth.email,
      reportId: reportIdValidation.value,
    });

    return responses.success({
      message: "Usuario baneado",
      user: result.user,
      sanction: result.sanction,
    });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException" || err.name === "UserNotFound") {
      return responses.error(404, "Usuario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.unbanUser = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const emailValidation = validateEmail(parsed.body.email);
    if (!emailValidation.ok) return emailValidation.response;

    const result = await liftActiveBanSanctionsForUser(docClient, emailValidation.value, auth.email);

    return responses.success({
      message: "Usuario desbaneado",
      user: result.user,
      liftedSanctions: result.lifted,
    });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Usuario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.updateUser = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const emailValidation = validateEmail(event.pathParameters?.email || parsed.body.email);
    if (!emailValidation.ok) return emailValidation.response;

    const body = parsed.body;
    const updateExpression = [];
    const expressionAttributeValues = {};
    const expressionAttributeNames = {};

    const setField = (field, value) => {
      updateExpression.push(`#${field} = :${field}`);
      expressionAttributeNames[`#${field}`] = field;
      expressionAttributeValues[`:${field}`] = value;
    };

    if (body.username !== undefined) {
      const validation = validateRequiredString(body, "username", { max: TEXT_LIMITS.username });
      if (!validation.ok) return validation.response;
      setField("username", validation.value);
    }

    if (body.bio !== undefined) {
      const validation = validateOptionalString(body, "bio", { max: TEXT_LIMITS.bio });
      if (!validation.ok) return validation.response;
      setField("bio", validation.value || "");
    }

    if (body.profilePicture !== undefined) {
      const validation = validateUrlString(body.profilePicture, "profilePicture");
      if (!validation.ok) return validation.response;
      setField("profilePicture", validation.value);
    }

    if (body.coverPicture !== undefined) {
      const validation = validateUrlString(body.coverPicture, "coverPicture");
      if (!validation.ok) return validation.response;
      setField("coverPicture", validation.value);
    }

    if (body.location !== undefined) {
      const validation = validateOptionalString(body, "location", { max: TEXT_LIMITS.location, nullable: true });
      if (!validation.ok) return validation.response;
      setField("location", validation.value);
    }

    if (body.interests !== undefined) {
      const validation = validateStringArray(body.interests, { label: "interests", maxItems: 20, maxItemLength: 60 });
      if (!validation.ok) return validation.response;
      setField("interests", validation.value);
    }

    if (body.specialty !== undefined) {
      const validation = validateOptionalString(body, "specialty", { max: TEXT_LIMITS.specialty, nullable: true });
      if (!validation.ok) return validation.response;
      setField("specialty", validation.value);
    }

    if (updateExpression.length === 0) {
      return responses.error(400, "No se proporcionaron campos para actualizar");
    }

    setField("updatedAt", new Date().toISOString());

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: emailValidation.value },
      UpdateExpression: `SET ${updateExpression.join(", ")}`,
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
      ConditionExpression: "attribute_exists(email)",
      ReturnValues: "ALL_NEW",
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Usuario actualizado", user: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Usuario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.reviewReport = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const { status } = parsed.body;
    const idValidation = validateRequiredString(parsed.body, "id", { label: "id de reporte", max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const notesValidation = validateOptionalString(parsed.body, "notes", { max: TEXT_LIMITS.reviewNotes });
    if (!notesValidation.ok) return notesValidation.response;

    const id = idValidation.value;
    const allowedStatuses = new Set(["reviewed", "dismissed", "actioned"]);

    if (!allowedStatuses.has(String(status))) return responses.error(400, "status debe ser reviewed, dismissed o actioned");

    const { Item: existing } = await docClient.send(new GetCommand({
      TableName: process.env.REPORTS_TABLE,
      Key: { id: String(id) }
    }));
    
    if (!existing) {
      return responses.error(404, "Reporte no encontrado");
    }

    const now = new Date().toISOString();
    const command = new UpdateCommand({
      TableName: process.env.REPORTS_TABLE,
      Key: { id: String(id) },
      UpdateExpression: "SET #status = :status, reviewedBy = :reviewedBy, reviewedAt = :reviewedAt, updatedAt = :updatedAt, reviewNotes = :notes",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":status": String(status),
        ":reviewedBy": String(auth.email),
        ":reviewedAt": now,
        ":updatedAt": now,
        ":notes": notesValidation.value || ""
      },
      ConditionExpression: "attribute_exists(id)",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    if (existing.status === "pending") {
      await createNotification(docClient, {
        recipientEmail: Attributes.reporterEmail,
        actorEmail: auth.email,
        type: "report_reviewed",
        message: "Tu reporte fue revisado",
        targetType: "report",
        targetId: id,
        metadata: { status }
      });
    }

    return responses.success({ message: "Reporte revisado", report: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Reporte no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.hidePublication = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const idValidation = validateRequiredString(parsed.body, "id", { label: "id de publicacion", max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const id = idValidation.value;

    const { Item: publication } = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) }
    }));

    if (!publication) return responses.error(404, "Publicacion no encontrada");

    const now = new Date().toISOString();
    const command = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) },
      UpdateExpression: "SET #status = :status, moderatedBy = :moderatedBy, moderatedAt = :moderatedAt, updatedAt = :updatedAt",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":status": "hidden",
        ":moderatedBy": String(auth.email),
        ":moderatedAt": now,
        ":updatedAt": now
      },
      ConditionExpression: "attribute_exists(id)",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    await createNotification(docClient, {
      recipientEmail: publication.creatorEmail || publication.userEmail,
      actorEmail: auth.email,
      type: "moderation_action",
      message: "Una publicacion tuya fue ocultada por moderacion",
      targetType: "publication",
      targetId: id
    });

    return responses.success({ message: "Publicacion oculta", publication: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Publicacion no encontrada");
    }
    return responses.error(500, err.message);
  }
};

module.exports.hideComment = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const idValidation = validateRequiredString(parsed.body, "id", { label: "id de comentario", max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const id = idValidation.value;

    const { Item: comment } = await docClient.send(new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) }
    }));

    if (!comment) return responses.error(404, "Comentario no encontrado");

    const now = new Date().toISOString();
    const command = new UpdateCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) },
      UpdateExpression: "SET #status = :status, moderatedBy = :moderatedBy, moderatedAt = :moderatedAt, updatedAt = :updatedAt",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":status": "hidden",
        ":moderatedBy": String(auth.email),
        ":moderatedAt": now,
        ":updatedAt": now
      },
      ConditionExpression: "attribute_exists(id)",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    await createNotification(docClient, {
      recipientEmail: comment.userEmail,
      actorEmail: auth.email,
      type: "moderation_action",
      message: "Un comentario tuyo fue ocultado por moderacion",
      targetType: "comment",
      targetId: id
    });

    return responses.success({ message: "Comentario oculto", comment: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Comentario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.listPublications = async (event) => {
  const publicationsHandler = require("./publications");
  return publicationsHandler.listAdmin(event);
};

module.exports.listAdminPublications = async (event) => {
  const publicationsHandler = require("./publications");
  return publicationsHandler.listAdmin(event);
};
