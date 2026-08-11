const { DynamoDBDocumentClient, PutCommand, UpdateCommand, DeleteCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { ROLES, promoteUserToCreator, requireAuthenticatedUser, sanitizeSignupRole } = require("../utils/auth");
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

module.exports.create = async (event) => {
  try {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const emailValidation = validateEmail(body.email);
    if (!emailValidation.ok) return emailValidation.response;

    const usernameValidation = validateRequiredString(body, "username", { max: TEXT_LIMITS.username });
    if (!usernameValidation.ok) return usernameValidation.response;

    const bioValidation = validateOptionalString(body, "bio", { max: TEXT_LIMITS.bio });
    if (!bioValidation.ok) return bioValidation.response;

    const locationValidation = validateOptionalString(body, "location", { max: TEXT_LIMITS.location, nullable: true });
    if (!locationValidation.ok) return locationValidation.response;

    const profilePictureValidation = validateUrlString(body.profilePicture, "profilePicture");
    if (!profilePictureValidation.ok) return profilePictureValidation.response;

    const coverPictureValidation = validateUrlString(body.coverPicture, "coverPicture");
    if (!coverPictureValidation.ok) return coverPictureValidation.response;

    const interestsValidation = validateStringArray(body.interests, { label: "interests", maxItems: 20, maxItemLength: 60 });
    if (!interestsValidation.ok) return interestsValidation.response;

    const specialtyValidation = validateOptionalString(body, "specialty", { max: TEXT_LIMITS.specialty, nullable: true });
    if (!specialtyValidation.ok) return specialtyValidation.response;

    const now = new Date().toISOString();

    const command = new PutCommand({
      TableName: process.env.USERS_TABLE,
      Item: {
        email: emailValidation.value,
        username: usernameValidation.value,
        role: sanitizeSignupRole(body.role),
        bio: bioValidation.value || "",
        profilePicture: profilePictureValidation.value,
        coverPicture: coverPictureValidation.value,
        location: locationValidation.value,
        interests: interestsValidation.value,
        specialty: specialtyValidation.value,
        followersCount: 0,
        followingCount: 0,
        ratingAvg: 0,
        ratingCount: 0,
        isBanned: false,
        createdAt: now,
        updatedAt: now
      },
      ConditionExpression: "attribute_not_exists(email)"
    });

    await docClient.send(command);

    return responses.created({ message: "Usuario creado correctamente" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "El usuario ya existe");
    }
    return responses.error(500, err.message);
  }
};

module.exports.update = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    
    const updateExpression = [];
    const expressionAttributeValues = {};
    const expressionAttributeNames = {};

    const allowedFields = ['username', 'bio', 'profilePicture', 'coverPicture', 'location', 'interests', 'specialty'];
    
    allowedFields.forEach(field => {
      if (body[field] !== undefined) {
        let nextValue = body[field];
        if (field === "username") {
          const validation = validateRequiredString(body, field, { max: TEXT_LIMITS.username });
          if (!validation.ok) throw validation.response;
          nextValue = validation.value;
        } else if (field === "bio") {
          const validation = validateOptionalString(body, field, { max: TEXT_LIMITS.bio });
          if (!validation.ok) throw validation.response;
          nextValue = validation.value || "";
        } else if (field === "location") {
          const validation = validateOptionalString(body, field, { max: TEXT_LIMITS.location, nullable: true });
          if (!validation.ok) throw validation.response;
          nextValue = validation.value;
        } else if (field === "profilePicture" || field === "coverPicture") {
          const validation = validateUrlString(body[field], field);
          if (!validation.ok) throw validation.response;
          nextValue = validation.value;
        } else if (field === "interests") {
          const validation = validateStringArray(body[field], { label: "interests", maxItems: 20, maxItemLength: 60 });
          if (!validation.ok) throw validation.response;
          nextValue = validation.value;
        } else if (field === "specialty") {
          const validation = validateOptionalString(body, field, { max: TEXT_LIMITS.specialty, nullable: true });
          if (!validation.ok) throw validation.response;
          nextValue = validation.value;
        }
        updateExpression.push(`#${field} = :${field}`);
        expressionAttributeValues[`:${field}`] = nextValue;
        expressionAttributeNames[`#${field}`] = field;
      }
    });

    if (updateExpression.length === 0) {
      return responses.error(400, "No se proporcionaron campos para actualizar");
    }

    updateExpression.push("#updatedAt = :updatedAt");
    expressionAttributeValues[":updatedAt"] = new Date().toISOString();
    expressionAttributeNames["#updatedAt"] = "updatedAt";

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(userEmail) },
      UpdateExpression: `SET ${updateExpression.join(", ")}`,
      ExpressionAttributeValues: expressionAttributeValues,
      ExpressionAttributeNames: expressionAttributeNames,
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Perfil actualizado", user: Attributes });
  } catch (err) {
    console.error(err);
    if (err?.statusCode) return err;
    return responses.error(500, err.message);
  }
};

module.exports.becomeCreator = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    if ([ROLES.ADMIN, ROLES.CREATOR].includes(auth.user.role)) {
      return responses.success({ message: "El modo creador ya esta activo", user: auth.user });
    }

    const user = await promoteUserToCreator(docClient, auth.email);
    return responses.success({ message: "Modo creador activado", user });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Usuario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.delete = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;

    const command = new DeleteCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(userEmail) }
    });

    await docClient.send(command);

    return responses.success({ message: "Cuenta eliminada correctamente" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.updateFcmToken = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const tokenValidation = validateRequiredString(parsed.body, "fcmToken", { label: "Token FCM", max: TEXT_LIMITS.fcmToken });
    if (!tokenValidation.ok) return tokenValidation.response;


    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(userEmail) },
      UpdateExpression: "SET fcmToken = :token, updatedAt = :updatedAt",
      ExpressionAttributeValues: {
        ":token": tokenValidation.value,
        ":updatedAt": new Date().toISOString()
      }
    });

    await docClient.send(command);

    return responses.success({ message: "Token FCM actualizado" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
