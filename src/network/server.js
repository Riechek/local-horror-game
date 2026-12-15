const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const os = require('os');

function createServer() {
    const app = express();
    const server = http.createServer(app);
    const io = new Server(server, {
        transports: ['websocket'],
        perMessageDeflate: false,
        httpCompression: false,
        pingInterval: 10000,
        pingTimeout: 20000,
        connectTimeout: 10000,
        maxHttpBufferSize: 1e6
    });
    app.use(express.static(path.join(__dirname, '../../public'), { etag: false }));
    return { app, server, io };
}

function getIPs() {
    const ifaces = os.networkInterfaces(), res = [];
    for (const n in ifaces) for (const i of ifaces[n]) if (i.family === 'IPv4' && !i.internal) res.push(i.address);
    return res;
}

module.exports = { createServer, getIPs };