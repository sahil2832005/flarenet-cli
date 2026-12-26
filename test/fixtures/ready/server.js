const express = require('express');
const app = express();

app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));
app.get('/', (req, res) => res.send('hello'));

const port = process.env.PORT || 3000;
const server = app.listen(port, () => console.log(`listening on ${port}`));

process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
});
