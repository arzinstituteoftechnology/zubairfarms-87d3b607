/// <reference types="npm:@types/react@18.3.1" />
import * as React from 'npm:react@18.3.1';
import { Body, Container, Head, Heading, Html, Preview, Text, Img, Link } from 'npm:@react-email/components@0.0.22';
import type { TemplateEntry } from './registry.ts';

type Props = {
  companyName?: string; date?: string; generatedAt?: string; provisional?: boolean;
  sales?: { party: string; source: string; meat: string; weight: number; rate: number; cost: number; total: number; profit: number }[];
  summary?: { label: string; amount: number }[];
  closings?: { meat: string; physical: number; variance: number }[];
};
const money = (v: number) => `PKR ${Number(v).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cell = { padding: '8px', borderBottom: '1px solid #eee', textAlign: 'left' as const, fontSize: '12px' };
const Email = ({ companyName = 'Your business', date = '', generatedAt, sales = [], summary = [], closings = [], provisional = false }: Props) => (
  <Html lang="en"><Head /><Preview>{companyName} — Daily business report {date}</Preview>
    <Body style={{ backgroundColor: '#ffffff', fontFamily: 'Inter, Arial, sans-serif', color: '#231d1a' }}>
      <Container style={{ padding: '24px', maxWidth: '900px' }}>
        <Img src="https://zubairfarm.com/__l5e/assets-v1/80f6222c-d983-4713-a3f5-02e61baae91f/logo.png" alt="Zubair MeatFlow" width="100" />
        <Heading style={{ color: '#a02222', fontSize: '24px' }}>Daily Business Report</Heading>
        <Text>{companyName} · {date} · Pakistan time</Text>
        <Text>This is an on-demand report of records available when requested, not a scheduled end-of-day report.</Text>
        <Text>The full report is also attached as a PDF, including sales detail, profit summary and finalized closing stock.</Text>
        {provisional && <Text style={{ color: '#946000' }}>Profit is provisional: not every meat type sold has a finalized, unreversed daily closing.</Text>}
        <Heading as="h2" style={{ fontSize: '18px' }}>Sales detail</Heading>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr>{['Shop / Invoice', 'Source', 'Meat', 'Kg', 'Rate', 'Cost / kg', 'Sales', 'Profit'].map(h => <th key={h} style={cell}>{h}</th>)}</tr></thead><tbody>
          {sales.map((r, i) => <tr key={i}><td style={cell}>{r.party}</td><td style={cell}>{r.source}</td><td style={cell}>{r.meat}</td><td style={cell}>{r.weight.toFixed(3)}</td><td style={cell}>{money(r.rate)}</td><td style={cell}>{money(r.cost)}</td><td style={cell}>{money(r.total)}</td><td style={cell}>{money(r.profit)}</td></tr>)}
          {!sales.length && <tr><td colSpan={8} style={cell}>No active sales on this date.</td></tr>}
        </tbody></table>
        <Heading as="h2" style={{ fontSize: '18px' }}>Profit Summary</Heading>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}><tbody>{summary.map((s, i) => <tr key={s.label} style={i === summary.length - 1 ? { fontWeight: 'bold', backgroundColor: '#fbf0f0' } : {}}><td style={cell}>{s.label}</td><td style={{ ...cell, textAlign: 'right' }}>{money(s.amount)}</td></tr>)}</tbody></table>
        <Heading as="h2" style={{ fontSize: '18px' }}>Finalized Closing Stock</Heading>
        {closings.length ? closings.map(r => <Text key={r.meat}>{r.meat}: physical stock {r.physical.toFixed(3)} kg · variance {r.variance.toFixed(3)} kg</Text>) : <Text>No finalized, unreversed closing on this date.</Text>}
        <Text style={{ fontSize: '12px', color: '#76635f' }}>Only active sales and finalized, unreversed closing variances are included. Gross − General Expenses − Delivery Expenses − Shortage Cost + Surplus Credit = Net Profit.</Text>
        {generatedAt && <Text style={{ fontSize: '12px', color: '#76635f' }}>Generated: {new Date(generatedAt).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })} (Pakistan time)</Text>}
        <Link href="https://zubairfarm.com/reports" style={{ color: '#a02222' }}>Open Reports Center</Link>
      </Container>
    </Body>
  </Html>
);
export const template = {
  component: Email,
  subject: (data: Record<string, any>) => `${data.companyName ?? 'Zubair MeatFlow'} — Daily Business Report ${data.date ?? ''}`,
  displayName: 'Daily Business Report',
  previewData: { companyName: 'Sample business', date: '2026-12-19', sales: [], summary: [{ label: 'Net Profit', amount: 0 }], closings: [] },
} satisfies TemplateEntry;
