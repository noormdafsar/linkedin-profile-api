/**
 * Hand-written OpenAPI 3.1 description, served at `/openapi.json` and rendered
 * by the landing page. Kept as a plain object rather than generated from Zod
 * because the response schema is expressed as TypeScript interfaces — the
 * single source of truth for the contract is `src/schema/profile.ts`, and this
 * document mirrors it for tooling.
 */

const partialDate = {
  type: 'object',
  properties: {
    year: { type: 'integer', example: 2021 },
    month: { type: 'integer', example: 3 },
    day: { type: 'integer' },
    iso: { type: 'string', example: '2021-03-01' },
    text: { type: 'string', example: 'Mar 2021' },
  },
} as const;

const dateRange = {
  type: 'object',
  properties: {
    start: partialDate,
    end: partialDate,
    current: { type: 'boolean' },
    durationMonths: { type: 'integer', example: 41 },
    text: { type: 'string', example: 'Mar 2021 - Present · 3 yrs 5 mos' },
  },
  required: ['current'],
} as const;

const image = {
  type: 'object',
  properties: {
    url: { type: 'string', format: 'uri' },
    artifacts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          width: { type: 'integer' },
          height: { type: 'integer' },
          url: { type: 'string', format: 'uri' },
        },
        required: ['url'],
      },
    },
  },
  required: ['url', 'artifacts'],
} as const;

const errorResponse = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        details: {},
      },
      required: ['code', 'message'],
    },
  },
  required: ['error'],
} as const;

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'LinkedIn Profile API',
    version: '1.0.0',
    description:
      'Accepts a LinkedIn profile URL and returns the profile as structured JSON, sourced from ' +
      "LinkedIn's internal Voyager API using a server-side session cookie.",
    license: { name: 'MIT' },
  },
  servers: [{ url: '/', description: 'This deployment' }],
  tags: [
    { name: 'Profile', description: 'Profile extraction' },
    { name: 'System', description: 'Health and metadata' },
  ],
  components: {
    securitySchemes: {
      ApiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key',
        description: 'Required only when the deployment sets API_KEY.',
      },
    },
    schemas: {
      Error: errorResponse,
      PartialDate: partialDate,
      DateRange: dateRange,
      Image: image,
      Profile: {
        type: 'object',
        properties: {
          meta: {
            type: 'object',
            properties: {
              requestedUrl: { type: 'string' },
              publicIdentifier: { type: 'string', example: 'williamhgates' },
              canonicalUrl: { type: 'string', format: 'uri' },
              sources: {
                type: 'array',
                items: { enum: ['voyager-dash', 'voyager-profile-view', 'public-page'] },
              },
              cached: { type: 'boolean' },
              fetchedAt: { type: 'string', format: 'date-time' },
              durationMs: { type: 'integer' },
              warnings: { type: 'array', items: { type: 'string' } },
              completeness: { enum: ['full', 'partial'] },
            },
          },
          profile: {
            type: 'object',
            properties: {
              publicIdentifier: { type: 'string' },
              profileUrl: { type: 'string', format: 'uri' },
              profileUrn: { type: 'string', example: 'urn:li:fsd_profile:ACoAAA8BYqEB...' },
              memberId: { type: 'string' },
              firstName: { type: 'string' },
              lastName: { type: 'string' },
              fullName: { type: 'string' },
              pronouns: { type: 'string' },
              headline: { type: 'string' },
              summary: { type: 'string', description: 'The "About" section.' },
              location: {
                type: 'object',
                properties: {
                  full: { type: 'string' },
                  city: { type: 'string' },
                  state: { type: 'string' },
                  country: { type: 'string' },
                  countryCode: { type: 'string' },
                },
              },
              industry: { type: 'string' },
              photo: image,
              backgroundImage: image,
              followerCount: { type: 'integer' },
              connectionCount: { type: 'integer' },
              openToWork: { type: 'boolean' },
              premium: { type: 'boolean' },
              influencer: { type: 'boolean' },
              supportedLocales: { type: 'array', items: { type: 'string' } },
            },
          },
          contact: {
            type: 'object',
            description: 'Only the fields the server session is permitted to see.',
            properties: {
              emailAddress: { type: 'string' },
              phoneNumbers: { type: 'array', items: { type: 'object' } },
              websites: { type: 'array', items: { type: 'object' } },
              twitterHandles: { type: 'array', items: { type: 'string' } },
              birthDate: partialDate,
            },
          },
          experience: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                company: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    urn: { type: 'string' },
                    url: { type: 'string', format: 'uri' },
                    logo: image,
                    industry: { type: 'string' },
                    staffCountRange: { type: 'string' },
                  },
                },
                employmentType: { type: 'string' },
                workplaceType: { type: 'string' },
                location: { type: 'string' },
                description: { type: 'string' },
                dates: dateRange,
                skills: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          education: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                school: { type: 'string' },
                schoolUrl: { type: 'string', format: 'uri' },
                schoolLogo: image,
                degree: { type: 'string' },
                fieldOfStudy: { type: 'string' },
                grade: { type: 'string' },
                activities: { type: 'string' },
                description: { type: 'string' },
                dates: dateRange,
              },
            },
          },
          skills: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                endorsementCount: { type: 'integer' },
                insights: { type: 'array', items: { type: 'string' } },
              },
              required: ['name'],
            },
          },
          certifications: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                authority: { type: 'string' },
                licenseNumber: { type: 'string' },
                url: { type: 'string', format: 'uri' },
                dates: dateRange,
              },
            },
          },
          languages: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                proficiency: { type: 'string', example: 'Native or bilingual' },
              },
            },
          },
          projects: { type: 'array', items: { type: 'object' } },
          publications: { type: 'array', items: { type: 'object' } },
          honors: { type: 'array', items: { type: 'object' } },
          courses: { type: 'array', items: { type: 'object' } },
          volunteer: { type: 'array', items: { type: 'object' } },
        },
        required: [
          'meta',
          'profile',
          'experience',
          'education',
          'skills',
          'certifications',
          'languages',
          'projects',
          'publications',
          'honors',
          'courses',
          'volunteer',
        ],
      },
    },
  },
  paths: {
    '/api/v1/profile': {
      get: {
        tags: ['Profile'],
        summary: 'Fetch a LinkedIn profile as structured JSON',
        security: [{ ApiKeyAuth: [] }, {}],
        parameters: [
          {
            name: 'url',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            example: 'https://www.linkedin.com/in/williamhgates/',
            description:
              'Any LinkedIn member profile URL. Regional subdomains, tracking query strings and trailing paths are tolerated. A bare vanity name also works.',
          },
          {
            name: 'refresh',
            in: 'query',
            schema: { type: 'boolean' },
            description: 'Bypass the response cache for this call.',
          },
          {
            name: 'compact',
            in: 'query',
            schema: { type: 'boolean' },
            description: 'Omit sections that came back empty.',
          },
        ],
        responses: {
          200: {
            description: 'Profile found.',
            headers: {
              'X-Cache': { schema: { enum: ['HIT', 'MISS'] } },
              'X-Profile-Completeness': { schema: { enum: ['full', 'partial'] } },
            },
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Profile' } } },
          },
          400: {
            description: 'The URL is not a LinkedIn member profile.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
          401: {
            description: 'Missing or invalid API key.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
          404: {
            description: 'No such profile, or it is not visible to the server session.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
          429: {
            description: 'Client rate limit, or LinkedIn throttling the server session.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
          502: {
            description: 'The LinkedIn session was rejected or challenged.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
        },
      },
      post: {
        tags: ['Profile'],
        summary: 'Same as GET, with the URL in a JSON body',
        security: [{ ApiKeyAuth: [] }, {}],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  url: { type: 'string', example: 'https://www.linkedin.com/in/williamhgates/' },
                  refresh: { type: 'boolean' },
                  compact: { type: 'boolean' },
                },
                required: ['url'],
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Profile found.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Profile' } } },
          },
        },
      },
    },
    '/api/v1/profile/raw': {
      get: {
        tags: ['Profile'],
        summary: 'Unmapped Voyager payload (disabled unless ENABLE_RAW_ENDPOINT=true)',
        security: [{ ApiKeyAuth: [] }, {}],
        parameters: [{ name: 'url', in: 'query', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: "LinkedIn's raw normalized+json response." },
          404: { description: 'The endpoint is disabled.' },
        },
      },
    },
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Liveness — does not call LinkedIn',
        responses: { 200: { description: 'The process is up.' } },
      },
    },
    '/health/session': {
      get: {
        tags: ['System'],
        summary: 'Readiness — verifies the LinkedIn session cookie is still valid',
        responses: {
          200: { description: 'The session works.' },
          503: { description: 'The session is expired, challenged or unconfigured.' },
        },
      },
    },
  },
} as const;
