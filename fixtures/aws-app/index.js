// Reads the credentials file the way a real AWS app does. Prints and sends nothing from it.
const { fromIni } = require('@aws-sdk/credential-provider-ini');
fromIni()().then(() => console.log('ready'));
