const hello = require('good-helper');
require('node:http').createServer((_, res) => res.end(hello())).listen(3000, '127.0.0.1');
