from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.tag import Tag
from ...types import Response


def _get_kwargs(
    id: str,
    *,
    body: Tag,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}

    _kwargs: dict[str, Any] = {
        "method": "put",
        "url": "/api/v1/finance/tags/{id}/".format(
            id=quote(str(id), safe=""),
        ),
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Tag | None:
    if response.status_code == 200:
        response_200 = Tag.from_dict(response.json())

        return response_200

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[Tag]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    id: str,
    *,
    client: AuthenticatedClient,
    body: Tag,
) -> Response[Tag]:
    r"""Transaction-level labels (\"Goa Trip 2026\") that cut across categories.

    A tag attaches to a LedgerTransaction (LedgerTransactionTag), never to a
    single posting: a split transaction tagged for a trip keeps its full
    per-category breakdown, and the tag reports count each transaction once.
    Deleting a tag removes only the label - no posting or amount changes - so
    unlike categories it needs no reassignment step.

    Args:
        id (str):
        body (Tag): `transaction_count` for the management screens' safe-delete flows.

            Read from a `usage_count` annotation when the viewset's queryset provides
            one (one query for a whole page), and counted directly otherwise - a
            create/update response has no annotation to read.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Tag]
    """

    kwargs = _get_kwargs(
        id=id,
        body=body,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    id: str,
    *,
    client: AuthenticatedClient,
    body: Tag,
) -> Tag | None:
    r"""Transaction-level labels (\"Goa Trip 2026\") that cut across categories.

    A tag attaches to a LedgerTransaction (LedgerTransactionTag), never to a
    single posting: a split transaction tagged for a trip keeps its full
    per-category breakdown, and the tag reports count each transaction once.
    Deleting a tag removes only the label - no posting or amount changes - so
    unlike categories it needs no reassignment step.

    Args:
        id (str):
        body (Tag): `transaction_count` for the management screens' safe-delete flows.

            Read from a `usage_count` annotation when the viewset's queryset provides
            one (one query for a whole page), and counted directly otherwise - a
            create/update response has no annotation to read.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Tag
    """

    return sync_detailed(
        id=id,
        client=client,
        body=body,
    ).parsed


async def asyncio_detailed(
    id: str,
    *,
    client: AuthenticatedClient,
    body: Tag,
) -> Response[Tag]:
    r"""Transaction-level labels (\"Goa Trip 2026\") that cut across categories.

    A tag attaches to a LedgerTransaction (LedgerTransactionTag), never to a
    single posting: a split transaction tagged for a trip keeps its full
    per-category breakdown, and the tag reports count each transaction once.
    Deleting a tag removes only the label - no posting or amount changes - so
    unlike categories it needs no reassignment step.

    Args:
        id (str):
        body (Tag): `transaction_count` for the management screens' safe-delete flows.

            Read from a `usage_count` annotation when the viewset's queryset provides
            one (one query for a whole page), and counted directly otherwise - a
            create/update response has no annotation to read.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Tag]
    """

    kwargs = _get_kwargs(
        id=id,
        body=body,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    id: str,
    *,
    client: AuthenticatedClient,
    body: Tag,
) -> Tag | None:
    r"""Transaction-level labels (\"Goa Trip 2026\") that cut across categories.

    A tag attaches to a LedgerTransaction (LedgerTransactionTag), never to a
    single posting: a split transaction tagged for a trip keeps its full
    per-category breakdown, and the tag reports count each transaction once.
    Deleting a tag removes only the label - no posting or amount changes - so
    unlike categories it needs no reassignment step.

    Args:
        id (str):
        body (Tag): `transaction_count` for the management screens' safe-delete flows.

            Read from a `usage_count` annotation when the viewset's queryset provides
            one (one query for a whole page), and counted directly otherwise - a
            create/update response has no annotation to read.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Tag
    """

    return (
        await asyncio_detailed(
            id=id,
            client=client,
            body=body,
        )
    ).parsed
