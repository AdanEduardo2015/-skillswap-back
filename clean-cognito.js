const { CognitoIdentityProviderClient, ListUsersCommand, AdminDeleteUserCommand } = require("@aws-sdk/client-cognito-identity-provider");

const client = new CognitoIdentityProviderClient({ region: "us-east-1" });

const userPoolId = "us-east-1_biQbutzMT";

const run = async () => {
  console.log(`🧹 Iniciando limpieza de usuarios en Cognito (${userPoolId})...`);
  try {
    let paginationToken = undefined;
    let totalDeleted = 0;

    do {
      const listRes = await client.send(new ListUsersCommand({
        UserPoolId: userPoolId,
        PaginationToken: paginationToken
      }));

      const users = listRes.Users || [];
      for (const user of users) {
        await client.send(new AdminDeleteUserCommand({
          UserPoolId: userPoolId,
          Username: user.Username
        }));
        totalDeleted++;
      }

      paginationToken = listRes.PaginationToken;
    } while (paginationToken);

    console.log(`✅ Se eliminaron ${totalDeleted} usuarios de Cognito.`);
  } catch (error) {
    console.error("❌ Error limpiando Cognito:", error);
  }
};

run();
