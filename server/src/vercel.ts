import express from 'express';
import { createApp } from './application.js';

// Vercel detects Express from this entrypoint and invokes the exported app
// as a function. Do not call app.listen() in a Vercel Function.
const { app } = createApp();

export default app;
