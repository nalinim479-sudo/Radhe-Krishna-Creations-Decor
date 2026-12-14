import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

interface GitHubDeployment {
    environment?: string;
    statuses_url: string;
    created_at: string;
    updated_at: string;
}

interface GitHubDeploymentStatus {
    state: string;
    description?: string;
    updated_at?: string;
}

async function getLatestProductionDeployment(
    owner: string,
    repo: string,
    headers: Record<string, string>
) {
    const deploymentsRes = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/deployments?per_page=20`,
        { headers, cache: 'no-store' }
    );

    if (!deploymentsRes.ok) {
        throw new Error(`GitHub deployments fetch failed: ${deploymentsRes.status}`);
    }

    const deployments = (await deploymentsRes.json()) as GitHubDeployment[];
    if (!Array.isArray(deployments) || deployments.length === 0) {
        return null;
    }

    // Only track Production (main) deployments so skipped/canceled drafts builds
    // do not override the live deployment status shown in TinaCMS.
    const prodDeployments = deployments.filter((d) =>
        typeof d.environment === 'string' && d.environment.toLowerCase().startsWith('production')
    );
    const candidates = prodDeployments.length > 0 ? prodDeployments : deployments;

    let fallback: { deployment: GitHubDeployment; status: GitHubDeploymentStatus } | null = null;

    for (const deployment of candidates) {
        const statusRes = await fetch(deployment.statuses_url, {
            headers,
            cache: 'no-store',
        });
        const statuses = statusRes.ok ? ((await statusRes.json()) as GitHubDeploymentStatus[]) : [];
        const latestStatus: GitHubDeploymentStatus =
            Array.isArray(statuses) && statuses.length > 0
                ? statuses[0]
                : { state: 'pending', description: 'No status yet' };

        if (!fallback) {
            fallback = { deployment, status: latestStatus };
        }

        if (latestStatus.state !== 'inactive') {
            return { deployment, status: latestStatus };
        }
    }

    return fallback;
}

export async function GET() {
    const token = process.env.GITHUB_TOKEN;
    const owner = process.env.GITHUB_OWNER;
    const repo = process.env.GITHUB_REPO;

    if (!token || !owner || !repo) {
        return NextResponse.json(
            { message: 'Missing GitHub configuration' },
            { status: 500 }
        );
    }

    const headers = {
        Authorization: `token ${token}`,
        Accept: 'application/vnd.github.v3+json',
    };

    try {
        const latest = await getLatestProductionDeployment(owner, repo, headers);

        if (!latest) {
            return NextResponse.json({ message: 'No deployments found' });
        }

        return NextResponse.json({
            state: latest.status.state,
            description: latest.status.description,
            created_at: latest.deployment.created_at,
            updated_at: latest.status.updated_at || latest.deployment.updated_at,
            environment: latest.deployment.environment,
        });
    } catch (error) {
        console.error('Status fetch error:', error);
        return NextResponse.json(
            { message: 'Internal server error' },
            { status: 500 }
        );
    }
}

export async function POST() {
    const token = process.env.GITHUB_TOKEN;
    const owner = process.env.GITHUB_OWNER;
    const repo = process.env.GITHUB_REPO;
    const base = process.env.GITHUB_BRANCH_MAIN || 'main';
    const head = process.env.GITHUB_BRANCH_DRAFT || 'drafts';

    if (!token || !owner || !repo) {
        return NextResponse.json(
            { message: 'Missing GitHub configuration (token, owner, or repo)' },
            { status: 500 }
        );
    }

    try {
        const response = await fetch(
            `https://api.github.com/repos/${owner}/${repo}/merges`,
            {
                method: 'POST',
                headers: {
                    Authorization: `token ${token}`,
                    Accept: 'application/vnd.github.v3+json',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    base,
                    head,
                    commit_message: 'Publish changes from TinaCMS drafts',
                }),
            }
        );

        // GitHub returns 204 No Content when branches are already in sync
        if (response.status === 204) {
            return NextResponse.json({ message: 'Nothing to publish (branches are already in sync)' });
        }

        const data = await response.json();

        if (response.ok) {
            return NextResponse.json({ message: 'Success', data });
        }

        return NextResponse.json(
            { message: data.message || 'Error merging branches' },
            { status: response.status }
        );
    } catch (error) {
        console.error('Publish error:', error);
        return NextResponse.json(
            { message: 'Internal server error' },
            { status: 500 }
        );
    }
}
