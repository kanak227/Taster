const express = require('express');
const app = express();
app.delete('/items/:id', (req, res) => res.json({ deleted: req.params.id }));
module.exports = app;
