import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/session'
import { getDictionary, hasLocale } from '@/dictionaries'
import { notFound, redirect } from 'next/navigation'
import { Suspense } from 'react'
import { unstable_cache } from 'next/cache'
import { RankEditClientPage } from '@/app/rank/[slug]/RankEditClientPage'
import { getCommunityData } from '@/lib/communityRankData'
import { combinedScore } from '@/lib/communityRankScore'

// Logged-in users get redirected to /[userName]/edit so the URL is shareable.
// Guests render the editor in-place — their list lives in localStorage until
// they sign in, then MergeAfterLogin uploads it.

function getEditableTopic(slug: string) {
  return unstable_cache(
    async () => {
      return prisma.topic.findUnique({
        where: { slug },
        select: {
          id: true,
          rankable: true,
          entries: {
            select: { id: true, title: true, titleEn: true, year: true, cover: true, kind: true, genres: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      })
    },
    [`topic-editable-v4-${slug}`],
    { tags: [`rank-${slug}`] }
  )()
}

async function GuestRankEditInner({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string; slug: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { lang, slug } = await params
  if (!hasLocale(lang)) notFound()

  const session = await getSession()
  if (session) {
    // Preserve the ?group=<id> query (and any future deep-link context) so
    // following a group invite link lands the user in the right group view.
    const sp = await searchParams
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(sp)) {
      if (typeof v === 'string') qs.set(k, v)
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    redirect(`/${lang}/rank/${slug}/${encodeURIComponent(session.username)}/edit${suffix}`)
  }

  // Fire both reads in parallel — topic shape (~1-2k entries) and community
  // vote data can resolve independently, so there's no reason to serialize.
  const [topic, community] = await Promise.all([
    getEditableTopic(slug),
    getCommunityData(slug, lang),
  ])
  if (!topic || !topic.rankable) notFound()

  const dict = getDictionary(lang)
  const scoreById = new Map<string, { tierCount: number; score: number }>()
  if (community) {
    for (const e of community.entries) {
      if (e.tierCount > 0) scoreById.set(e.id, { tierCount: e.tierCount, score: combinedScore(e) })
    }
  }
  const entries = topic.entries.map(e => {
    const s = scoreById.get(e.id)
    return {
      id: e.id,
      title: e.title,
      titleEn: e.titleEn,
      year: e.year,
      cover: e.cover,
      kind: (e.kind === 'SAGA' ? 'SAGA' : 'FILM') as 'FILM' | 'SAGA',
      genres: (e.genres ?? '').split(',').map(s => parseInt(s, 10)).filter(Number.isFinite),
      tierCount: s?.tierCount ?? 0,
      score: s?.score ?? 0,
    }
  })

  return (
    <RankEditClientPage
      topicSlug={slug}
      entries={entries}
      initialLists={[]}
      currentUserId={null}
      ownerUsername={null}
      t={dict.rankings}
    />
  )
}

export default function RankEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string; slug: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  return (
    <Suspense fallback={<div style={{ minHeight: '60vh' }} />}>
      <GuestRankEditInner params={params} searchParams={searchParams} />
    </Suspense>
  )
}
