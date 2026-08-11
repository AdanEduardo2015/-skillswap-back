const { GetCommand, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const responses = require("./responses");

let CognitoIdentityProviderClient;
let AdminUpdateUserAttributesCommand;

try {
  ({
    CognitoIdentityProviderClient,
    AdminUpdateUserAttributesCommand
  } = require("@aws-sdk/client-cognito-identity-provider"));
} catch {
  CognitoIdentityProviderClient = null;
  AdminUpdateUserAttributesCommand = null;
}

const ROLES = {
  ADMIN: "admin",
  CREATOR: "creator",
  CONSUMER: "consumer",
  GUEST: "guest",
};

const LEGACY_ROLE_MAP = {
  admin: ROLES.ADMIN,
  admins: ROLES.ADMIN,
  creator: ROLES.CREATOR,
  creators: ROLES.CREATOR,
  user: ROLES.CONSUMER,
  users: ROLES.CONSUMER,
  viewer: ROLES.CONSUMER,
  viewers: ROLES.CONSUMER,
  consumer: ROLES.CONSUMER,
  consumers: ROLES.CONSUMER,
  moderator: ROLES.CREATOR,
  moderators: ROLES.CREATOR,
  guest: ROLES.GUEST,
  guests: ROLES.GUEST,
};

const KNOWN_ROLES = new Set(Object.values(ROLES));

const normalizeRole = (role) => {
  const normalizedRole = String(role || "").trim().toLowerCase();
  return LEGACY_ROLE_MAP[normalizedRole] || (KNOWN_ROLES.has(normalizedRole) ? normalizedRole : ROLES.CONSUMER);
};

const getHeader = (headers, name) => {
  const normalizedName = String(name).toLowerCase();
  return Object.entries(headers || {}).find(([key]) => key.toLowerCase() === normalizedName)?.[1] || null;
};

const asFirstString = (value) => {
  if (Array.isArray(value)) return value[0] ? String(value[0]) : null;
  return value ? String(value) : null;
};

const isTruthy = (value) => ["1", "true", "yes", "si"].includes(String(value || "").trim().toLowerCase());

const hasRealCognitoUserPool = () => {
  const userPoolId = String(process.env.COGNITO_USER_POOL_ID || "").trim();
  return Boolean(userPoolId && !userPoolId.startsWith("REPLACE_WITH_"));
};

let cognitoClient;

const getCognitoClient = () => {
  if (!CognitoIdentityProviderClient) return null;
  if (!cognitoClient) {
    cognitoClient = new CognitoIdentityProviderClient({
      region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1",
    });
  }
  return cognitoClient;
};

const updateCognitoUserRole = async (email, role) => {
  if (isTruthy(process.env.IS_OFFLINE) || !hasRealCognitoUserPool()) return;

  const client = getCognitoClient();
  if (!client || !AdminUpdateUserAttributesCommand) {
    throw new Error("No se pudo cargar el cliente de Cognito para sincronizar el rol");
  }

  await client.send(new AdminUpdateUserAttributesCommand({
    UserPoolId: process.env.COGNITO_USER_POOL_ID,
    Username: String(email),
    UserAttributes: [
      { Name: "custom:role", Value: role },
    ],
  }));
};

const usernameFromEmail = (email) => {
  const localPart = String(email || "").split("@")[0];
  return localPart || String(email || "Usuario");
};

const getClaimRole = (claims) => {
  const groups = Array.isArray(claims?.["cognito:groups"]) ? claims["cognito:groups"] : [];
  return [
    claims?.["custom:role"],
    claims?.role,
    ...groups,
  ].find((role) => role && LEGACY_ROLE_MAP[String(role).trim().toLowerCase()]);
};

const shouldAutoProvisionAuthUser = () =>
  process.env.IS_OFFLINE || isTruthy(process.env.AUTH_AUTO_CREATE_USERS);

const isLocalDynamoTransientError = (error) => {
  if (!shouldAutoProvisionAuthUser()) return false;

  const message = String(error?.message || "");
  return error?.code === "ECONNREFUSED" ||
    error?.name === "ResourceNotFoundException" ||
    message.includes("ECONNREFUSED") ||
    message.includes("Cannot do operations on a non-existent table");
};

const parseJson = (value) => {
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
};

const decodeJwtPayload = (token) => {
  const payload = String(token || "").split(".")[1];
  console.log(`[AUTH DEBUG] Token payload split: ${payload}`);
  if (!payload) return null;

  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
    const decoded = parseJson(Buffer.from(padded, "base64").toString("utf8"));
    console.log(`[AUTH DEBUG] Decoded JWT Payload:`, decoded);
    return decoded;
  } catch (error) {
    console.log(`[AUTH DEBUG] Failed to decode JWT payload:`, error);
    return null;
  }
};

const getBearerToken = (headers) => {
  const authorization = asFirstString(getHeader(headers, "authorization"));
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1] || null;
  console.log(`[AUTH DEBUG] Authorization header: ${authorization}, Extracted token: ${token}`);
  return token;
};

const getOfflineJwtClaims = (event) => {
  const tokenClaims = decodeJwtPayload(getBearerToken(event?.headers));
  if (tokenClaims) return tokenClaims;

  const claimsHeader = getHeader(event?.headers, "x-apigw-claims");
  const headerClaims = claimsHeader ? parseJson(claimsHeader) : null;
  if (headerClaims) return headerClaims;

  const email =
    getHeader(event?.headers, "x-apigw-claim-email") ||
    getHeader(event?.headers, "x-local-user-email");

  return email ? { email } : null;
};

const getOfflineUserFromEvent = (event) => {
  const email = getHeader(event?.headers, "x-local-user-email");
  if (!email) return null;

  const role = normalizeRole(
    getHeader(event?.headers, "x-local-user-role") ||
    (String(email).toLowerCase().includes("admin") ? ROLES.ADMIN : ROLES.CONSUMER)
  );

  return {
    email: String(email),
    username: String(getHeader(event?.headers, "x-local-user-name") || email),
    role,
    isBanned: false,
  };
};

const getRequesterClaims = (event) => {
  const authorizerClaims = event?.requestContext?.authorizer?.jwt?.claims;
  if (authorizerClaims) return authorizerClaims;

  if (process.env.IS_OFFLINE) {
    return getOfflineJwtClaims(event);
  }

  return null;
};

const getRequesterEmail = (event) => {
  const claims = getRequesterClaims(event);
  return asFirstString(claims?.email);
};

const getUserByEmail = async (docClient, email) => {
  if (!email) return null;

  try {
    const { checkAndLiftExpiredBans } = require("./sanctions");
    await checkAndLiftExpiredBans(docClient, email);
  } catch (err) {
    console.error("Error running checkAndLiftExpiredBans in getUserByEmail:", err);
  }

  const { Item } = await docClient.send(new GetCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email: String(email) },
  }));

  if (!Item) return null;

  return {
    ...Item,
    role: normalizeRole(Item.role),
    isBanned: Item.isBanned === true,
  };
};

const buildAuthenticatedUserFromClaims = (event, email) => {
  const claims = getRequesterClaims(event) || {};
  const now = new Date().toISOString();
  const username =
    asFirstString(claims.name) ||
    asFirstString(claims["cognito:username"]) ||
    usernameFromEmail(email);
  const profilePicture = asFirstString(claims.picture);
  const role = normalizeRole(getClaimRole(claims));

  return {
    email: String(email),
    username,
    role,
    bio: "",
    profilePicture,
    coverPicture: null,
    location: null,
    interests: [],
    specialty: null,
    followersCount: 0,
    followingCount: 0,
    ratingAvg: 0,
    ratingCount: 0,
    isBanned: false,
    createdAt: now,
    updatedAt: now,
  };
};

const createAuthenticatedUserFromClaims = async (docClient, event, email) => {
  const user = buildAuthenticatedUserFromClaims(event, email);

  try {
    await docClient.send(new PutCommand({
      TableName: process.env.USERS_TABLE,
      Item: user,
      ConditionExpression: "attribute_not_exists(email)",
    }));
    return user;
  } catch (error) {
    if (error?.name === "ConditionalCheckFailedException") {
      return getUserByEmail(docClient, email);
    }

    throw error;
  }
};

const requireAuthenticatedUser = async (docClient, event, options: { allowBanned?: boolean } = {}) => {
  if (process.env.IS_OFFLINE) {
    const offlineUser = getOfflineUserFromEvent(event);
    if (offlineUser) {
      let resolvedUser = offlineUser;
      try {
        resolvedUser = await getUserByEmail(docClient, offlineUser.email) || offlineUser;
      } catch {
        resolvedUser = offlineUser;
      }

      if (!options.allowBanned && resolvedUser.isBanned) {
        return {
          ok: false,
          response: responses.error(403, "Usuario baneado"),
        };
      }

      return {
        ok: true,
        email: resolvedUser.email,
        user: resolvedUser,
      };
    }
  }

  const email = getRequesterEmail(event);

  if (!email) {
    return {
      ok: false,
      response: responses.error(401, "No autorizado"),
    };
  }

  let user;
  try {
    user = await getUserByEmail(docClient, email);
  } catch (error) {
    if (isLocalDynamoTransientError(error)) {
      user = buildAuthenticatedUserFromClaims(event, email);
    } else {
      throw error;
    }
  }

  if (!user) {
    if (shouldAutoProvisionAuthUser()) {
      try {
        user = await createAuthenticatedUserFromClaims(docClient, event, email);
      } catch (error) {
        if (isLocalDynamoTransientError(error)) {
          user = buildAuthenticatedUserFromClaims(event, email);
        } else {
          throw error;
        }
      }
    }

    if (!user) {
      return {
        ok: false,
        response: responses.error(404, "Usuario no encontrado"),
      };
    }
  }

  if (!options.allowBanned && user.isBanned) {
    return {
      ok: false,
      response: responses.error(403, "Usuario baneado"),
    };
  }

  return {
    ok: true,
    email,
    user,
  };
};

const requireAdmin = async (docClient, event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth || !auth.ok || !auth.user) {
      return auth || {
        ok: false,
        response: responses.error(401, "No autorizado"),
      };
    }

    if (auth.user.role !== ROLES.ADMIN) {
      return {
        ok: false,
        response: responses.error(403, "No tienes permisos de administrador"),
      };
    }

    return auth;
  } catch (err) {
    console.error("Error en requireAdmin:", err);
    return {
      ok: false,
      response: responses.error(401, "No autorizado"),
    };
  }
};

const requireCreator = async (docClient, event) => {
  const auth = await requireAuthenticatedUser(docClient, event);
  if (!auth.ok) return auth;

  if (![ROLES.ADMIN, ROLES.CREATOR].includes(auth.user.role)) {
    return {
      ok: false,
      response: responses.error(403, "No tienes permisos de creador"),
    };
  }

  return auth;
};

const canManageResource = (user, ownerEmail) =>
  user?.role === ROLES.ADMIN || user?.email === ownerEmail;

const promoteUserToCreator = async (docClient, email) => {
  const { Attributes } = await docClient.send(new UpdateCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email: String(email) },
    UpdateExpression: "SET #role = :role, updatedAt = :updatedAt",
    ExpressionAttributeNames: { "#role": "role" },
    ExpressionAttributeValues: {
      ":role": ROLES.CREATOR,
      ":updatedAt": new Date().toISOString(),
    },
    ConditionExpression: "attribute_exists(email)",
    ReturnValues: "ALL_NEW",
  }));

  await updateCognitoUserRole(email, ROLES.CREATOR);

  return {
    ...Attributes,
    role: normalizeRole(Attributes?.role),
    isBanned: Attributes?.isBanned === true,
  };
};

const sanitizeSignupRole = () => ROLES.CONSUMER;

module.exports = {
  ROLES,
  canManageResource,
  getRequesterClaims,
  getRequesterEmail,
  getUserByEmail,
  normalizeRole,
  promoteUserToCreator,
  requireAdmin,
  requireAuthenticatedUser,
  requireCreator,
  sanitizeSignupRole,
};
