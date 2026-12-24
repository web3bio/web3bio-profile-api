# Web3.bio Profile API

Universal Identity & Domain Resolver API for Ethereum, ENS ecosystem, Lens, Farcaster, and Solana.

Web3.bio Profile API enables developers to easily and quickly integrate Web3 universal profiles from Ethereum / ENS, Farcaster, Lens, Basenames, Linea Name Service, Solana / SNS, and more into their apps. These APIs are already integrated into [Web3.bio](https://web3.bio) search and profile services.

**Live docs:** [https://api.web3.bio](https://api.web3.bio)

See [API keys and limits](#api-keys-and-limits) for authentication and credit costs.

## Supported Platforms

Web3.bio Profile API indexes identity data from public verifiable connections and on-chain records.

- Ethereum Name Service (ENS)
- Lens Protocol
- Farcaster
- Basenames
- Celonames
- Linea Name Service
- Solana Name Service (SNS)
- Space ID
- Unstoppable Domains

## API Endpoints

Base URL: `https://api.web3.bio`

| Endpoint                             | Description                                           |
| ------------------------------------ | ----------------------------------------------------- |
| `GET /profile/{identity}`            | Universal profile across platforms                    |
| `GET /profile/{platform}/{identity}` | Platform-specific profile                             |
| `GET /profile/batch/{ids}`           | Batch profile query                                   |
| `GET /ns/{identity}`                 | Name service resolution (replace `profile` with `ns`) |
| `GET /ns/batch/{ids}`                | Batch name service query                              |
| `GET /credential/{identity}`         | Verifiable credentials                                |
| `GET /domain/{identity}`             | Domain WHOIS-style query                              |
| `GET /wallet/{identity}`             | Wallet holdings and positions                         |
| `GET /avatar/{identity}`             | Profile avatar                                        |
| `GET /avatar/svg/{identity}`         | SVG avatar                                            |
| `GET /quota`                         | Remaining credits for the supplied API key            |

Platform-specific routes are available under `/profile` and `/ns` for `ens`, `ethereum`, `farcaster`, `lens`, `basenames`, `linea`, `solana`, and `sns`.

See the [interactive API documentation](https://api.web3.bio) for request/response examples.

## Partner APIs

Partner endpoints return tailored response formats for third-party integrations.

| Endpoint                            | Description                                                                        |
| ----------------------------------- | ---------------------------------------------------------------------------------- |
| `GET /partner/etherscan/{identity}` | Profile data formatted for Etherscan (ENS, Lens, Farcaster, Ethereum, Solana, SNS) |

## Profile Kit

For React developers, [web3bio-profile-kit](https://www.npmjs.com/package/web3bio-profile-kit) provides hooks, types, and components for fetching and displaying Web3 profile data.

```bash
pnpm add web3bio-profile-kit
```

## API keys and limits

All data endpoints require a funded API key in the `X-API-KEY: Bearer {API_KEY}` header. Only `/avatar/*` and `/<handle>` discovery are public without a key. To obtain a key, contact Web3.bio on [X](https://x.com/web3bio) or [Telegram](https://t.me/web3dotbio).

Each key shares its rate limit across endpoints. Plus allows 20 requests per 10 seconds and Pro allows 80 requests per 10 seconds.

Charges apply to `2xx` and `404` responses, including cache hits. Other responses cost zero credits.

| Credits per request | Endpoints |
| --- | --- |
| 1 | Individual non-Twitter lookups under `/profile/*`, `/ns/*` and `/profile/web2/*`, plus `/domain`, `/credential`, `/badge`, `/search`, `/social`, `/partner` and `/refresh` |
| 3 | `/wallet/*` and individual Twitter lookups under `/profile/*`, `/ns/*` and `/profile/web2/*` |
| 5 | `/profile/batch/*` and `/ns/batch/*`, regardless of platform |
| 0 | `/quota` (key required), `/avatar/*` and `/<handle>` discovery, even with a key |

Data requests return `401 Unauthorized` for a missing key or insufficient balance. For a valid key, the response includes `X-Quota-Remaining`. An invalid key or insufficient permissions return `403 Forbidden`. Access to `/wallet/*` and `/profile/web2/*` requires a role above 6. If you receive `429`, wait for the number of seconds in `Retry-After` before trying again.

If the API cannot confirm the balance, you still receive the data and the header is omitted. To check your balance separately, call `GET /quota` with your key. It returns a result such as `{"remaining":98}`, costs zero credits, and counts toward your rate limit.

## Contributing

Feel free to submit a pull request to propose bug fixes and improvements. You may also give feature feedback or report bugs to [Web3.bio Twitter](https://x.com/web3bio) and the [Telegram group](https://t.me/web3dotbio).

## License

[MIT](LICENSE)
