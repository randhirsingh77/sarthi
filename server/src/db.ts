import mongoose from 'mongoose';
import { config } from './config.js';

// When MONGODB_URI is empty we fall back to an in-memory MongoDB so the app
// is fully usable with zero setup. Data is lost on restart, hence the loud
// warning. mongodb-memory-server is a devDependency, so it is loaded with a
// dynamic import: a production install without dev deps still boots as long
// as a real MONGODB_URI is set.

interface MemoryServerHandle {
  getUri(): string;
  stop(): Promise<boolean>;
}

let memoryServer: MemoryServerHandle | null = null;

export async function connectDb(): Promise<void> {
  if (mongoose.connection.readyState === 1) return;

  const uri = config.mongodbUri();
  if (uri) {
    await mongoose.connect(uri);
    console.log('[db] connected to MongoDB (MONGODB_URI)');
    return;
  }

  console.warn(
    '[db] WARNING: MONGODB_URI is empty — using an in-memory demo database. ' +
      'All data will be lost when the server restarts. Set MONGODB_URI for persistence.',
  );
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  memoryServer = await MongoMemoryServer.create();
  await mongoose.connect(memoryServer.getUri());
  console.log('[db] connected to in-memory demo MongoDB');
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
