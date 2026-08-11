const { ROLES, getUserByEmail } = require("./auth");

const firstString = (...values) => {
  const value = values.find((item) => item !== undefined && item !== null && String(item).trim() !== "");
  return value === undefined ? "" : String(value).trim();
};

const getPublicationOwnerEmail = (publication) =>
  firstString(
    publication?.authorEmail,
    publication?.creatorEmail,
    publication?.userEmail,
    publication?.user?.email,
    publication?.author?.email,
    publication?.email,
    publication?.Correo_electronico,
    publication?.correo
  );

const usernameFromEmail = (email) => {
  const localPart = String(email || "").split("@")[0];
  return localPart || String(email || "Usuario");
};

const getPublicationAuthorSnapshot = (publication) => {
  const source = publication || {};
  const user = source.user || source.author || {};

  return {
    email: firstString(
      user.email,
      source.authorEmail,
      source.creatorEmail,
      source.userEmail,
      source.email,
      source.Correo_electronico,
      source.correo
    ),
    username: firstString(
      user.username,
      source.authorUsername,
      source.authorName,
      source.creatorUsername,
      source.creatorName,
      source.userName,
      source.username,
      source.nombre_usuario,
      source.Nombre_usuario
    ),
    profilePicture: firstString(
      user.profilePicture,
      user.profilePicUrl,
      source.authorProfilePicture,
      source.authorProfilePicUrl,
      source.creatorProfilePicture,
      source.creatorProfilePicUrl,
      source.profilePicture,
      source.profilePicUrl,
      source.avatarUrl,
      source.Url_foto_perfil,
      source.url_foto_perfil,
      source.foto_perfil
    ),
    role: firstString(user.role, source.authorRole, source.creatorRole, source.userRole, source.role),
  };
};

const toPublicUserSummary = (user, fallbackEmail, fallback = null) => {
  const snapshot = fallback || {};
  const email = firstString(user?.email, snapshot.email, fallbackEmail);
  if (!email) return undefined;

  const username = firstString(user?.username, snapshot.username) || usernameFromEmail(email);
  const profilePicture = firstString(user?.profilePicture, user?.profilePicUrl, snapshot.profilePicture) || null;

  return {
    email: String(email),
    username,
    profilePicture,
    profilePicUrl: profilePicture,
    coverPicture: user?.coverPicture || null,
    role: user?.role || snapshot.role || ROLES.CONSUMER,
    bio: user?.bio || "",
    specialty: user?.specialty || null,
    followersCount: Number(user?.followersCount || 0),
    followingCount: Number(user?.followingCount || 0),
    ratingAvg: Number(user?.ratingAvg || 0),
    ratingCount: Number(user?.ratingCount || 0),
    isBanned: user?.isBanned === true,
    isVerified: user?.isVerified === true,
  };
};

const loadPublicationAuthors = async (docClient, publications = []) => {
  const emails = [
    ...new Set(
      publications
        .map(getPublicationOwnerEmail)
        .filter(Boolean)
        .map((email) => String(email))
    ),
  ];

  const authorByEmail = new Map();

  await Promise.all(emails.map(async (email) => {
    let user = null;
    try {
      user = await getUserByEmail(docClient, email);
    } catch {
      user = null;
    }
    authorByEmail.set(email, user);
  }));

  return authorByEmail;
};

const withPublicationAuthor = (publication, authorByEmail) => {
  const ownerEmail = getPublicationOwnerEmail(publication);
  const normalizedOwnerEmail = ownerEmail ? String(ownerEmail) : "";
  const snapshot = getPublicationAuthorSnapshot(publication);
  const author = normalizedOwnerEmail
    ? toPublicUserSummary(authorByEmail.get(normalizedOwnerEmail), normalizedOwnerEmail, snapshot)
    : toPublicUserSummary(null, snapshot.email, snapshot);

  return {
    ...publication,
    authorId: publication.authorId || normalizedOwnerEmail || undefined,
    authorEmail: publication.authorEmail || normalizedOwnerEmail || undefined,
    authorUsername: publication.authorUsername || author?.username,
    authorProfilePicture: publication.authorProfilePicture || author?.profilePicture || undefined,
    userEmail: publication.userEmail || publication.creatorEmail || normalizedOwnerEmail || undefined,
    creatorEmail: publication.creatorEmail || publication.userEmail || normalizedOwnerEmail || undefined,
    user: author,
  };
};

const enrichPublicationAuthors = async (docClient, publications = []) => {
  if (!publications || publications.length === 0) return [];
  const authorByEmail = await loadPublicationAuthors(docClient, publications);
  return publications.map((publication) => withPublicationAuthor(publication, authorByEmail));
};

module.exports = {
  enrichPublicationAuthors,
  getPublicationAuthorSnapshot,
  getPublicationOwnerEmail,
  loadPublicationAuthors,
  toPublicUserSummary,
  withPublicationAuthor,
};
