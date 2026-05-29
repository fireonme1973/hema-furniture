// src/lib/stock-alert-config.ts
import fs from 'fs';
import path from 'path';

const CONFIG_FILE = path.join(process.cwd(), 'stock-alert-config.json');
const DEFAULT_THRESHOLD = 5;

interface StockAlertConfig {
  threshold: number;
  updatedAt: string;
}

function readConfig(): StockAlertConfig {
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    return JSON.parse(raw) as StockAlertConfig;
  } catch {
    return { threshold: DEFAULT_THRESHOLD, updatedAt: new Date().toISOString() };
  }
}

function writeConfig(config: StockAlertConfig): void {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
}

export function getStockThreshold(): number {
  return readConfig().threshold;
}

export function setStockThreshold(threshold: number): StockAlertConfig {
  const config: StockAlertConfig = {
    threshold: Math.max(0, Math.floor(threshold)),
    updatedAt: new Date().toISOString(),
  };
  writeConfig(config);
  return config;
}

export function getStockAlertConfig(): StockAlertConfig {
  return readConfig();
}
