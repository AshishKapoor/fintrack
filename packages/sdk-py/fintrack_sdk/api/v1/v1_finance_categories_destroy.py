from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...types import UNSET, Response, Unset


def _get_kwargs(
    id: str,
    *,
    reassign_to: int | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["reassign_to"] = reassign_to

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "delete",
        "url": "/api/v1/finance/categories/{id}/".format(
            id=quote(str(id), safe=""),
        ),
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Any | None:
    if response.status_code == 204:
        return None

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[Any]:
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
    reassign_to: int | Unset = UNSET,
) -> Response[Any]:
    """Delete a category without ever deleting ledger history.

    A posting's category FK is CASCADE at the database level, so a bare
    delete of a used category would take the postings with it - and the
    zero-sum trigger would then abort the commit with an opaque error.
    Instead: refuse (409, with the count) unless the caller names a
    same-kind category to move the postings to. Archiving
    (`is_archived`) remains the way to retire a category while keeping
    its history exactly as it is.

    Args:
        id (str):
        reassign_to (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any]
    """

    kwargs = _get_kwargs(
        id=id,
        reassign_to=reassign_to,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


async def asyncio_detailed(
    id: str,
    *,
    client: AuthenticatedClient,
    reassign_to: int | Unset = UNSET,
) -> Response[Any]:
    """Delete a category without ever deleting ledger history.

    A posting's category FK is CASCADE at the database level, so a bare
    delete of a used category would take the postings with it - and the
    zero-sum trigger would then abort the commit with an opaque error.
    Instead: refuse (409, with the count) unless the caller names a
    same-kind category to move the postings to. Archiving
    (`is_archived`) remains the way to retire a category while keeping
    its history exactly as it is.

    Args:
        id (str):
        reassign_to (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any]
    """

    kwargs = _get_kwargs(
        id=id,
        reassign_to=reassign_to,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)
